"""python3 scripts/dataset/test_heard.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from heard import heard, sound_name  # noqa: E402

LABELS = {"cps": 0.5, "cycles": 1, "n_onsets": 4, "events": [
    {"i": 2, "t": 0.0, "kind": "drum", "s": "cp", "bank": "RolandTR909"}, {"i": 0, "t": 0.0, "kind": "pitched", "pitch": 60},
    {"i": 3, "t": 1.0, "kind": "sample", "s": "breaks"}, {"i": 1, "t": 1.333333, "kind": "pitched", "pitch": 62, "s": "supersaw"}]}


def report(*left_out, **other):
    return {"cps": 0.5, "cycles": 1, "events": 4, "left_out": [{"i": i, "t": t} for i, t in left_out], **other}


class Heard(unittest.TestCase):
    def test_the_labels_of_missing_events_go(self):
        usable = [e for e in LABELS["events"] if e["kind"] != "sample"]
        there, silent = heard(usable, LABELS, report((1, 1.333333), (3, 1.0)))
        self.assertEqual([e["i"] for e in there], [2, 0])
        self.assertEqual([sound_name(e) for e in silent], ["supersaw"])
        self.assertEqual(heard(usable, LABELS, report()), (usable, []))

    def test_another_song_is_refused(self):
        for other in (report(events=5), report(cps=0.6), report((1, 0.5))):
            with self.assertRaises(ValueError):
                heard(LABELS["events"], LABELS, other)

    def test_names(self):
        self.assertEqual([sound_name(e) for e in LABELS["events"]], ["RolandTR909 cp", "triangle", "breaks", "supersaw"])


if __name__ == "__main__":
    unittest.main()
