#!/usr/bin/env python3
"""Tests for the programs that make the library: small scores written here, no files of others.

    python3 library/test_library.py
"""
from __future__ import annotations

import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

import musicxml  # noqa: E402
import openings  # noqa: E402
from choose import arranged  # noqa: E402
from read import CHOIRS, claimed, mixed_up  # noqa: E402


def note(name: str, long: int, voice: int = 1, more: str = "") -> str:
    """note("C#4", 4): a pitch and its length in quarters of a quarter note; "-" is a rest, "+C4" sounds with the one
    before."""
    chord = "<chord/>" if name[0] == "+" else ""
    name = name.lstrip("+")
    if name == "-":
        what = "<rest/>"
    else:
        sharp = f"<alter>{name.count('#') - name.count('b')}</alter>" if len(name) > 2 else ""
        what = f"<pitch><step>{name[0]}</step>{sharp}<octave>{name[-1]}</octave></pitch>"
    return f"<note>{chord}{what}<duration>{long}</duration>{more}<voice>{voice}</voice><staff>{(voice - 1) // 4 + 1}</staff></note>"


def back(long: int) -> str:
    return f"<backup><duration>{long}</duration></backup>"


def tempo_text(words: str, bpm: int | None = None) -> str:
    sound = f'<sound tempo="{bpm}"/>' if bpm else ""
    return f"<direction><direction-type><words>{words}</words></direction-type>{sound}</direction>"


def score(*parts: tuple[str, int, list[str]], meter: str = "4/4", fifths: int = 0, transpose: str = "") -> ET.Element:
    """Parts as (name, General MIDI program from 1, bars)."""
    heads = "".join(
        f'<score-part id="P{i}"><part-name>{name}</part-name><midi-instrument id="P{i}-I1"><midi-program>{program}'
        f"</midi-program></midi-instrument></score-part>" for i, (name, program, _) in enumerate(parts))
    over, under = meter.split("/")
    out = []
    for i, (_, _, bars) in enumerate(parts):
        staves = 2 if any("<voice>5</voice>" in b for b in bars) else 1
        first = (f"<attributes><divisions>4</divisions><key><fifths>{fifths}</fifths></key><time><beats>{over}</beats>"
                 f"<beat-type>{under}</beat-type></time><staves>{staves}</staves>{transpose}</attributes>")
        out.append(f'<part id="P{i}">' + "".join(
            f'<measure number="{k + 1}">{first if not k else ""}{bar}</measure>' for k, bar in enumerate(bars)) + "</part>")
    return ET.fromstring(
        "<score-partwise><identification><encoding><software>MuseScore 3.6.2</software></encoding></identification>"
        f"<part-list>{heads}</part-list>{''.join(out)}</score-partwise>")


def read(*parts, **more) -> musicxml.Piece:
    return musicxml.understand(score(*parts, **more))


def heard(piece: musicxml.Piece) -> list[tuple[int, int, int]]:
    """(beginning, length, pitch), in quarters of a quarter note."""
    return [(n.at // 120, n.long // 120, n.pitch) for n in piece.notes]


SCALE = "".join(note(n, 4) for n in ("C5", "D5", "E5", "F5"))
REPEAT = '<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>'
DOUBLE = '<barline location="right"><bar-style>light-light</bar-style></barline>'


class Reading(unittest.TestCase):
    def test_hands(self):
        bar = note("E5", 8) + note("+G5", 8) + note("C5", 8) + back(16) + note("C3", 16, 5)
        piece = read(("Piano", 1, [bar]))
        self.assertEqual([(s.name, s.number, s.of) for s in piece.staves], [("Piano", 0, 2), ("Piano", 1, 2)])
        self.assertEqual(heard(piece), [(0, 16, 48), (0, 8, 76), (0, 8, 79), (8, 8, 72)])
        self.assertEqual([n.staff for n in piece.notes], [1, 0, 0, 0])

    def test_a_hand_that_reaches_over_stays_the_same_hand(self):
        over = note("G4", 4, 5).replace("<staff>2</staff>", "<staff>1</staff>")
        piece = read(("Piano", 1, [note("E5", 16) + back(16) + note("C3", 4, 5) + over + note("-", 8, 5)]))
        self.assertEqual([(n.pitch, n.staff) for n in piece.notes], [(48, 1), (76, 0), (67, 1)])

    def test_tied_notes_are_one(self):
        start, both, stop = '<tie type="start"/>', '<tie type="stop"/><tie type="start"/>', '<tie type="stop"/>'
        piece = read(("Flute", 74, [note("-", 12) + note("A4", 4, 1, start), note("A4", 16, 1, both),
                                    note("A4", 4, 1, stop) + note("A4", 12)]))
        self.assertEqual(heard(piece), [(12, 24, 69), (36, 12, 69)])

    def test_a_clarinet_sounds_lower_than_it_is_written(self):
        down = "<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>"
        piece = read(("Clarinet in Bb", 72, [SCALE]), fifths=2, transpose=down)
        self.assertEqual([n.pitch for n in piece.notes], [70, 72, 74, 75])
        self.assertEqual(piece.bars[0].fifths, 0)  # written in D, sounds in C

    def test_grace_notes_and_hidden_ones_are_left_out(self):
        grace = "<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice></note>"
        hidden = note("C2", 8).replace("<note>", '<note print-object="no">')
        piece = read(("Flute", 74, [grace + note("C5", 8) + hidden]))
        self.assertEqual(heard(piece), [(0, 8, 72)])
        self.assertTrue(piece.notes[0].free)

    def test_a_staff_that_is_hidden_as_a_whole_is_meant_to_be_heard(self):
        hidden = SCALE.replace("<note>", '<note print-object="no">')
        piece = read(("Flute", 74, [note("C5", 16)]), ("Guitar", 25, [hidden]))
        self.assertEqual([(n.pitch, n.doubt) for n in piece.notes if n.staff == 1],
                         [(72, True), (74, True), (76, True), (77, True)])

    def test_a_line_after_every_second_bar_only(self):
        piece = read(("Flute", 74, [SCALE + SCALE, SCALE + SCALE + DOUBLE]))
        self.assertEqual([(b.at // 120, b.long // 120, b.ends) for b in piece.bars],
                         [(0, 16, ""), (16, 16, ""), (32, 16, ""), (48, 16, "double")])

    def test_behind_the_first_ending_one_goes_back(self):
        first = '<barline location="right"><ending number="1" type="stop"/></barline>'
        self.assertEqual([b.ends for b in read(("Flute", 74, [SCALE, SCALE + first, SCALE])).bars], ["", "repeat", ""])

    def test_three_in_the_time_of_two_fill_the_bar(self):
        # a third of a quarter does not fit into fours: the file says 1, the kind of note says a third
        three = '<type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
        piece = read(("Flute", 74, ["".join(note("C5", 1, 1, three) for _ in range(12)), SCALE]))
        self.assertEqual([n.at for n in piece.notes[:4]], [0, 160, 320, 480])
        self.assertEqual(piece.notes[12].at, 1920)


class Choosing(unittest.TestCase):
    def test_an_upbeat_has_a_bar_of_its_own(self):
        piece = read(("Flute", 74, [note("G4", 4)] + [SCALE] * 9))
        o = openings.opening(piece)
        self.assertEqual((o["bars"], o["upbeat"]), (10, True))
        self.assertEqual(o["notes"][0][:3], [300, 100, 67])
        self.assertEqual(o["notes"][1][:3], [400, 100, 72])

    def test_ends_where_the_piece_goes_back(self):
        bars = [SCALE] * 6
        bars[4] += REPEAT
        self.assertEqual(openings.opening(read(("Flute", 74, bars)))["bars"], 5)
        bars = [SCALE] * 20
        bars[9] += DOUBLE
        self.assertEqual(openings.opening(read(("Flute", 74, [tempo_text("", 120) + bars[0]] + bars[1:])))["bars"], 10)
        self.assertEqual(openings.opening(read(("Flute", 74, [SCALE] * 20)))["bars"], 8)  # 96 beats a minute: 20 seconds

    def test_does_not_begin_with_silence(self):
        rest = note("-", 16)
        o = openings.opening(read(("Flute", 74, [rest, rest] + [SCALE] * 8)))
        self.assertEqual((o["from"], o["notes"][0][0]), (3, 0))

    def test_a_choir_that_enters_late_begins_with_the_choir(self):
        hands = SCALE + back(16) + note("C3", 16, 5)
        sung = [note("-", 16)] * 12 + [note("G4", 8) * 2] * 8
        o = openings.opening(read(("Choir", 53, sung), ("Piano", 1, [hands] * 20)))
        self.assertEqual((o["from"], [x["name"] for x in o["lines"]]), (13, ["voice", "right hand", "left hand"]))

    def test_begins_at_a_beat_that_somebody_has_chosen(self):
        o = openings.opening(read(("Flute", 74, [SCALE] * 12)), start="3:3", bars=5, bpm=70)
        self.assertEqual((o["from"], o["upbeat"], o["bars"], o["bpm"]), (3, True, 5, 70))
        self.assertEqual(o["notes"][0][:3], [200, 100, 76])

    def test_finds_a_melody_that_everybody_knows(self):
        # up two, up two, down four, in another key and in the left hand, on the second beat of the ninth bar
        still, tune = note("C5", 16) + back(16), "".join(note(n, 4, 5) for n in ("-", "D3", "E3", "F#3"))
        bars = [still + note("C3", 16, 5)] * 8 + [still + tune, still + note("D3", 16, 5)] + [still + note("C3", 16, 5)] * 3
        piece = read(("Piano", 1, bars))
        self.assertEqual(openings.find_theme(piece, [2, 2, -4]), "9:2")
        self.assertEqual(openings.find_theme(piece, [2, 2, -5]), "")

    def test_five_and_six_in_turn_are_eleven(self):
        def meter(over: int) -> str:
            return f"<attributes><time><beats>{over}</beats><beat-type>4</beat-type></time></attributes>"
        bars = [(meter(6) if k % 2 else meter(5)) + note("C5", 4) * (6 if k % 2 else 5) for k in range(12)]
        o = openings.opening(read(("Flute", 74, bars), meter="5/4"))
        self.assertEqual((o["meter"], o["beat"], o["notes"][11][0]), ("11/4", 11, 1100))

    def test_only_one_meter(self):
        other = "<attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>"
        bars = [SCALE] * 5 + [other + "".join(note(n, 4) for n in ("C5", "D5", "E5"))] * 6
        self.assertEqual(openings.opening(read(("Flute", 74, bars)))["bars"], 5)

    def test_tempo_from_a_number_a_word_or_the_title(self):
        def bpm(first: str, title: str = "", meter: str = "4/4") -> int:
            return openings.opening(read(("Flute", 74, [first + SCALE] + [SCALE] * 9), meter=meter), title=title)["bpm"]
        self.assertEqual(bpm(tempo_text("Allegro", 132)), 132)
        self.assertEqual(bpm(tempo_text("Adagio cantabile")), 58)
        self.assertEqual(bpm(tempo_text("Adagio", 120)), 58)    # 120 is what the program writes by itself
        self.assertEqual(bpm(tempo_text("Allegro ma non troppo")), 112)
        self.assertEqual(bpm("", "Funeral March"), 108)
        self.assertEqual(bpm("", "Something"), 96)

    def test_three_eighths_and_six_eighths(self):
        six = "".join(note("C5", 2) for _ in range(6))
        o = openings.opening(read(("Flute", 74, [tempo_text("", 90) + six] + [six] * 9), meter="6/8"))
        self.assertEqual((o["beat"], o["bpm"]), (2, 60))        # 90 quarters are 60 dotted quarters
        self.assertEqual([n[0] for n in o["notes"][:4]], [0, 33, 67, 100])
        o = openings.opening(read(("Flute", 74, [six] * 10), meter="6/8"))
        self.assertEqual(o["bpm"], 62)                          # nobody says anything
        o = openings.opening(read(("Flute", 74, [tempo_text("Andante") + six] + [six] * 9), meter="6/8"))
        self.assertEqual(o["bpm"], 46)                          # 76 is for the beat of three eighths, less when it is slow
        three = "".join(note("C5", 2) for _ in range(3))
        o = openings.opening(read(("Flute", 74, [tempo_text("", 72) + three] + [three] * 9), meter="3/8"))
        self.assertEqual((o["beat"], o["bpm"]), (1.5, 72))


class Arrangers(unittest.TestCase):
    def test_in_any_language_and_glued_to_a_name(self):
        for text in ("Canon in D Brass Quintet Pachelbelarr. Will Fisher", "Gymnopedie Composed by: Erik SatieArranged by: A. B.",
                     "Gnossienne Arranjo para Violão Solo", "Pavane Arreglo para cuarteto", "Elias 4-stimmig bearbeitet von A. B.",
                     "Prelude Johann Sebastian BachTranscribed by A. B.", "The Blue Bird Stanford (1852-1924)ed. A. B.",
                     "Ave Maria String Quartet Rearranged", "Lamentaciones No.9versión de"):
            self.assertTrue(arranged(text), text)

    def test_other_words(self):
        for text in ("Edward MacDowell: To a Wild Rose", "Requiem Choralbearbeitung WoO 46", "I Lombardi: Preludio ed Introduzione",
                     "The Marriage of Figaro Overture", "Bach's chorale harmonisations", "Barrios", "Carl Friedrich Abel"):
            self.assertFalse(arranged(text), text)


class Rights(unittest.TestCase):
    """Marked as free by the person who uploaded it, but the score or its description says something else."""

    def says(self, printed: str = "", text: str = "", user: int = 1) -> str:
        piece = musicxml.understand(ET.fromstring(
            f"<score-partwise><identification><rights>{printed}</rights></identification><credit><credit-words>Minuet"
            f"</credit-words></credit><part-list/></score-partwise>"))
        return claimed(piece, user, text)

    def test_a_claim_in_the_score(self):
        for claim in ("© 2012", "All Rights Reserved", "Please don't copy", "© 2000 by the Choral Public Domain Library"):
            self.assertEqual(self.says(claim), "somebody claims rights in it", claim)
        for fine in ("", "Public Domain", "No copyright. Transcribed from a print of 1621", "MuseScore 2013"):
            self.assertEqual(self.says(fine), "", fine)

    def test_another_licence_in_the_description(self):
        self.assertTrue(self.says(text="From a tunebook, Creative Commons cc by-nc-sa licenced."))
        self.assertTrue(self.says(text="Reproduced under the terms of the Choral Public Domain Library (CPDL) License"))
        for fine in ("Released under Creative Commons Zero", "Copyright: Public Domain", "removed because of copyright, by mistake"):
            self.assertEqual(self.says(text=fine), "", fine)

    def test_the_account_with_editions_of_a_choir_library(self):
        self.assertTrue(self.says(user=CHOIRS))
        self.assertEqual(self.says("This edition is released into the public domain", user=CHOIRS), "")


class Labels(unittest.TestCase):
    """PDMX's table and its files do not always belong together."""

    def test_another_score_in_the_file(self):
        piece = read(("Piano", 1, [SCALE] * 3), fifths=2)
        wrong = lambda bars, key, title="Aria": mixed_up(piece, {"bars": bars, "key": key}, title)
        self.assertTrue(wrong(70, "A♭ major, F minor"))
        self.assertTrue(wrong(70, "F\u00e2\u0099\u00af major, D\u00e2\u0099\u00af minor"))  # the sign is broken in the table
        self.assertFalse(wrong(3, "A♭ major, F minor"))  # as many bars: it is the same score
        self.assertFalse(wrong(4, "D major, B minor"))   # somebody has added a bar
        self.assertFalse(wrong(70, "E♭ major, C minor", "Aria (A = 415 Hz)"))
        self.assertFalse(wrong(None, None))


class Lines(unittest.TestCase):
    def names(self, *parts) -> list[tuple[str, str]]:
        return [(x["name"], x["sound"]) for x in openings.opening(read(*parts))["lines"]]

    def test_hands_and_instruments(self):
        both = SCALE + back(16) + note("C3", 16, 5)
        self.assertEqual(self.names(("Violine", 41, [SCALE] * 4), ("Klavier", 1, [both] * 4)),
                         [("violin", "gm_violin"), ("right hand", "piano"), ("left hand", "piano")])
        self.assertEqual(self.names(*[(n, 53, [SCALE.replace("5</octave>", f"{o}</octave>")] * 4)
                                      for n, o in (("Sopran", 5), ("Alt", 4), ("T.", 3), ("Bass", 2))]),
                         [("soprano", "gm_choir_aahs"), ("alto", "gm_choir_aahs"), ("tenor", "gm_choir_aahs"),
                          ("bass", "gm_choir_aahs")])
        self.assertEqual(self.names(("Violin I", 41, [SCALE] * 4), ("Violin II", 41, [note("C4", 16)] * 4)),
                         [("violin 1", "gm_violin"), ("violin 2", "gm_violin")])

    def test_a_tablature_is_the_same_once_more(self):
        self.assertEqual(self.names(("Guitar", 25, [SCALE] * 4), ("Guitar tab", 25, [SCALE] * 4)),
                         [("guitar", "gm_acoustic_guitar_nylon")])

    def test_an_orchestra_becomes_at_most_six(self):
        def melody(octave: int) -> str:
            return SCALE.replace("5</octave>", f"{octave}</octave>")
        parts = [("Flauto", 74, [melody(6)] * 4), ("Oboe", 69, [melody(5)] * 4), ("Clarinetto", 72, [note("A4", 16)] * 4),
                 ("Fagotto", 71, [note("E3", 16)] * 4), ("Corno I", 61, [note("G4", 8) * 2] * 4),
                 ("Corno II", 61, [note("E4", 8) * 2] * 4), ("Violino I", 41, [melody(5)] * 4),
                 ("Viola", 42, [note("B3", 4) * 4] * 4), ("Violoncello", 43, [note("C3", 16)] * 4)]
        o = openings.opening(read(*parts))
        # the oboe and the violin play what the flute plays, and the two horns are one line
        self.assertEqual([x["name"] for x in o["lines"]], ["flute", "clarinet", "bassoon", "horn", "viola", "cello"])
        horns = [n[2] for n in o["notes"] if n[4] == 3 and n[0] == 0]
        self.assertEqual(horns, [64, 67])


if __name__ == "__main__":
    unittest.main()
