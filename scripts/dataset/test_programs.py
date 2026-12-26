"""python3 scripts/dataset/test_programs.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from programs import DRUM_PITCH, RECORDED, SYNTHS, assign_programs, base_sound  # noqa: E402

# GM_DRUM_NOTES in amt/src/config/vocabulary.py of YourMT3
MODEL_DRUMS = {36, 35, 37, 2, 38, 40, 42, 44, 22, 46, 26, 56, 43, 41, 45, 47, 48, 50, 58, 51, 53, 59, 52, 49, 57, 55}


def notes(sound, *pitches):
    return [{"kind": "pitched", "pitch": p, **({"s": sound} if sound else {})} for p in pitches]


class Programs(unittest.TestCase):
    def test_a_low_synthesizer_is_a_bass_and_a_low_piano_is_a_piano(self):
        song = notes("sawtooth", 36, 40, 72) + notes("square", 48, 60) + notes("piano", 24, 28) + notes(None, 30)
        self.assertEqual(assign_programs(song), {"sawtooth": 38, "square": 80, "piano": 0, "triangle": 38})

    def test_the_family_of_a_recording(self):
        song = notes("recorder_tenor_sus", 60) + notes("kalimba3:2", 60) + notes("gm_oboe", 40) + notes("super64_vib", 60)
        self.assertEqual(assign_programs(song), {"recorder_tenor_sus": 74, "kalimba3": 12, "gm_oboe": 68, "super64_vib": 22})
        self.assertEqual(base_sound({"s": "Piano:1"}), "piano")

    def test_the_model_has_a_class_for_each(self):
        self.assertTrue(all(0 <= p < 96 for p in [*SYNTHS.values(), *RECORDED.values()]))
        self.assertEqual({s for s, p in DRUM_PITCH.items() if p not in MODEL_DRUMS}, {"tb", "perc"})


if __name__ == "__main__":
    unittest.main()
