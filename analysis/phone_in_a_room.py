#!/usr/bin/env python3
"""A phone in a room: what the page hears when a song plays on another device.

"Listen" on the start page records with a phone what a laptop on the same table
plays. The model has heard clean files only. How much of a song it loses on the
way can be measured with songs whose notes are known: this program leads their
clean recording through the speaker of a laptop, a room and the microphone of a
phone, and leaves every note where it is. The labels stay true, and the same
evaluation can run on both.

    speaker      nothing below 150 Hz (24 dB per octave)
    room         0.4 s until a sound is 60 dB quieter; what comes straight from
                 the speaker is 6 dB louder than all that the walls send back
    noise        25 dB below the song, like a quiet room: more low than high
    microphone   up to 8 kHz: 16,000 samples per second, one channel

The numbers are typical ones, not measured ones. The same song always gets the
same room and the same noise, another song gets others.

    # one recording
    python analysis/phone_in_a_room.py clean.wav room.wav
    # the first 20 songs of an evaluation: writes mix_room.wav next to every
    # mix.wav, and a list that differs from the first one only in the recordings
    python analysis/phone_in_a_room.py strudel_test_file_list.json \\
        strudelroom_test_file_list.json --songs 20

Needs numpy and scipy.
"""
import argparse
import json
import sys
from math import gcd
from pathlib import Path

import numpy as np
from scipy import signal

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "dataset"))
from augment_audio import _rng_for, read_wav, write_wav  # noqa: E402

LOWEST_HZ = 150
QUIET_AFTER_S = 0.4
DIRECT_DB = 6
FIRST_WALL_S = 0.004  # a way that is 1.4 m longer than the straight one
NOISE_DB = -25
RATE = 16000


def loudness(x, sr):
    """RMS where the song plays: of all 50 ms pieces that are not 40 dB below the loudest one."""
    n = max(1, sr // 20)
    pieces = np.add.reduceat(x.astype(np.float64) ** 2, np.arange(0, len(x), n)) / n
    return float(np.sqrt(np.mean(pieces[pieces >= pieces.max() * 1e-4])))


def speaker(x, sr):
    return signal.sosfilt(signal.butter(4, LOWEST_HZ, "highpass", fs=sr, output="sos"), x)


def echoes(sr, rng):
    """The room as one sound: what is left of a click. It begins with the click itself, so no note moves."""
    t = np.arange(int(1.25 * QUIET_AFTER_S * sr)) / sr
    out = rng.standard_normal(len(t)) * 10 ** (-3 * t / QUIET_AFTER_S)
    out[t < FIRST_WALL_S] = 0
    out *= 10 ** (-DIRECT_DB / 20) / np.sqrt(np.sum(out**2))
    out[0] = 1
    return out


def hum(n, sr, rng):
    """Noise that loses 3 dB per octave from 50 Hz on, with a loudness of 1."""
    waves = np.fft.rfft(rng.standard_normal(n))
    out = np.fft.irfft(waves / np.sqrt(np.maximum(np.fft.rfftfreq(n, 1 / sr), 50)), n)
    return out / np.sqrt(np.mean(out**2))


def phone_in_a_room(x, sr, rng):
    """x: a clean recording, one channel. Returns the same length of time at 16 kHz, its loudest sample at 0.9."""
    y = signal.fftconvolve(speaker(x, sr), echoes(sr, rng))[: len(x)]
    if sr != RATE:
        by = gcd(RATE, sr)
        y = signal.resample_poly(y, RATE // by, sr // by)
    if not np.any(y):
        return y.astype(np.float32)
    y += hum(len(y), RATE, rng) * loudness(y, RATE) * 10 ** (NOISE_DB / 20)
    return (y * 0.9 / np.max(np.abs(y))).astype(np.float32)


def listen(clean: Path, room: Path, name: str):
    x, sr = read_wav(clean)
    y = phone_in_a_room(x, sr, _rng_for(0, name, 0))
    write_wav(room, y, RATE)
    return len(y)


def listen_to_list(source: Path, target: Path, songs: int):
    """The entries of a YourMT3 file list, with the same notes and the recording from the room."""
    entries = list(json.loads(source.read_text()).values())[: songs or None]
    out = {}
    for i, entry in enumerate(entries):
        clean = Path(entry["mix_audio_file"])
        room = clean.with_name(f"{clean.stem}_room.wav")
        frames = listen(clean, room, clean.parent.name)
        out[str(i)] = {**entry, "mix_audio_file": str(room), "n_frames": frames}
    target.write_text(json.dumps(out, indent=4) + "\n")
    print(f"{len(out)} songs of {source.name}: recordings next to the clean ones, list in {target}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path, help="a .wav file, or a *_file_list.json of the evaluation")
    ap.add_argument("target", type=Path, help="where the recording or the new list goes")
    ap.add_argument("--songs", type=int, default=0, help="only the first N songs of a list")
    args = ap.parse_args()
    if args.source.resolve() == args.target.resolve():
        raise SystemExit("the clean one would be lost: choose another target")
    if args.source.suffix == ".json":
        listen_to_list(args.source, args.target, args.songs)
    else:
        listen(args.source, args.target, args.source.stem)


if __name__ == "__main__":
    main()
