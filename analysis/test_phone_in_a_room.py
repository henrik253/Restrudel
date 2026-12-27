"""python3 analysis/test_phone_in_a_room.py"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from phone_in_a_room import RATE, echoes, listen_to_list, loudness, phone_in_a_room, speaker, write_wav  # noqa: E402


def dice(seed=1):
    return np.random.default_rng(seed)


def tone(hz, seconds, sr, loud=0.3):
    return loud * np.sin(2 * np.pi * hz * np.arange(int(seconds * sr)) / sr)


def level(x, hz, sr):
    """How loud one tone is in x, in dB."""
    wave = np.exp(-2j * np.pi * hz * np.arange(len(x)) / sr)
    return 20 * np.log10(2 * np.abs(np.mean(x * wave * np.hanning(len(x)) * 2)) + 1e-12)


class PhoneInARoom(unittest.TestCase):
    def test_the_speaker_plays_nothing_below_150_hz(self):
        for hz, least, most in ((40, -99, -40), (60, -99, -30), (150, -3.5, -2.5), (300, -0.5, 0.1), (1000, -0.1, 0.1)):
            x = tone(hz, 2, 44100)
            change = level(speaker(x, 44100), hz, 44100) - level(x, hz, 44100)
            self.assertTrue(least <= change <= most, f"{hz} Hz: {change:.1f} dB")

    def test_the_room_is_60_db_quieter_after_0_4_s(self):
        for sr in (16000, 44100):
            out = echoes(sr, dice())
            left = 10 * np.log10(np.cumsum(out[:0:-1] ** 2)[::-1] / np.sum(out[1:] ** 2))
            early, late = np.argmax(left < -5), np.argmax(left < -25)
            self.assertAlmostEqual((late - early) / sr * 3, 0.4, delta=0.04)
            self.assertAlmostEqual(10 * np.log10(1 / np.sum(out[1:] ** 2)), 6, places=6)

    def test_the_noise_is_25_db_below_the_song_and_a_pause_does_not_count(self):
        for pause in (1.5, 9):
            song = np.concatenate([tone(500, 4, RATE), np.zeros(int(pause * RATE))])
            heard = phone_in_a_room(song, RATE, dice())
            noise = heard[-RATE:]  # the room has been quiet for half a second
            self.assertAlmostEqual(20 * np.log10(np.sqrt(np.mean(noise**2)) / loudness(heard[: 4 * RATE], RATE)), -25, delta=0.7)

    def test_no_note_moves_and_the_length_stays(self):
        for sr in (16000, 22050, 44100, 48000):
            x = np.zeros(3 * sr)
            for at in (0.5, 1.25, 2.6):
                x[int(at * sr) : int((at + 0.02) * sr)] = tone(1000, 0.02, sr)
            heard = phone_in_a_room(x, sr, dice())
            self.assertEqual(len(heard), 3 * RATE)
            for at in (0.5, 1.25, 2.6):
                near = np.abs(heard[int((at - 0.1) * RATE) : int((at + 0.1) * RATE)])
                begins = np.argmax(near > near.max() / 4) / RATE - 0.1
                self.assertLess(abs(begins), 0.002, f"{sr} Hz, the note at {at} s")

    def test_the_microphone_hears_nothing_above_8_khz(self):
        heard = phone_in_a_room(tone(1000, 2, 48000) + tone(10000, 2, 48000), 48000, dice())
        self.assertLess(level(heard, 6000, RATE) - level(heard, 1000, RATE), -45)  # 10 kHz would come back as 6 kHz

    def test_a_song_goes_the_whole_way(self):
        # all pitches at once for two seconds, then nothing
        heard = phone_in_a_room(np.concatenate([0.1 * dice(5).standard_normal(2 * RATE), np.zeros(RATE)]), RATE, dice())
        song, after = heard[: 2 * RATE], heard[int(2.02 * RATE) : int(2.06 * RATE)]
        power = np.abs(np.fft.rfft(song)) ** 2  # two values per Hz
        self.assertLess(10 * np.log10(np.mean(power[60:150]) / np.mean(power[1000:4000])), -9)  # no bass: the speaker
        self.assertAlmostEqual(20 * np.log10(np.sqrt(np.mean(after**2)) / loudness(song, RATE)), -12, delta=2.5)  # the room

    def test_the_same_song_sounds_the_same_every_time(self):
        x = tone(440, 1, RATE)
        self.assertTrue(np.array_equal(phone_in_a_room(x, RATE, dice(1)), phone_in_a_room(x, RATE, dice(1))))
        self.assertFalse(np.array_equal(phone_in_a_room(x, RATE, dice(1)), phone_in_a_room(x, RATE, dice(2))))
        self.assertAlmostEqual(float(np.max(np.abs(phone_in_a_room(x, RATE, dice())))), 0.9, places=5)
        self.assertFalse(np.any(phone_in_a_room(np.zeros(RATE), RATE, dice())))

    def test_a_list_keeps_everything_but_the_recordings(self):
        with tempfile.TemporaryDirectory() as folder:
            home, entries = Path(folder), {}
            for i, name in enumerate(("a", "b", "c")):
                (home / name).mkdir()
                write_wav(home / name / "mix.wav", tone(300, 1, 32000), 32000)
                entries[str(i)] = {"strudel_id": name, "n_frames": 32000, "mix_audio_file": str(home / name / "mix.wav"),
                                   "notes_file": f"{name}_notes.npy"}
            source, target = home / "strudel_test_file_list.json", home / "strudelroom_test_file_list.json"
            source.write_text(json.dumps(entries))
            before = [(home / name / "mix.wav").read_bytes() for name in ("a", "b")]
            listen_to_list(source, target, 2)
            made = json.loads(target.read_text())
            self.assertEqual(list(made), ["0", "1"])
            for i, name in enumerate(("a", "b")):
                room = home / name / "mix_room.wav"
                self.assertEqual(made[str(i)], {**entries[str(i)], "mix_audio_file": str(room), "n_frames": RATE})
                self.assertEqual(room.stat().st_size, 44 + 2 * RATE)
                self.assertEqual((home / name / "mix.wav").read_bytes(), before[i])
            self.assertNotEqual((home / "a" / "mix_room.wav").read_bytes(), (home / "b" / "mix_room.wav").read_bytes())
            self.assertFalse((home / "c" / "mix_room.wav").exists())
            self.assertEqual(json.loads(source.read_text()), entries)


if __name__ == "__main__":
    unittest.main()
