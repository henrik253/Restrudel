"""Which instrument a label names, by the name of its sound. The table is data_gen/instruments.json."""
import json
import re
from pathlib import Path
from statistics import median

_TABLE = json.loads((Path(__file__).resolve().parents[2] / "data_gen" / "instruments.json").read_text())
DRUM_PITCH, SYNTHS, RECORDED = _TABLE["drums"], _TABLE["synths"], _TABLE["recorded"]
SYNTH_BASS = 38
BASS_SPLIT_PITCH = 48  # C3


def base_sound(event):
    """"kalimba:3" -> "kalimba"; note(...) without .s() plays a triangle."""
    return re.sub(r":\d+$", "", event.get("s", "triangle")).lower()


def assign_programs(events):
    """Per song: the program of each pitched sound. A recorded instrument is what it is. A
    synthesizer is a Synth Lead, or a Synth Bass when its median note lies below C3."""
    pitches = {}
    for ev in events:
        if ev["kind"] == "pitched":
            pitches.setdefault(base_sound(ev), []).append(ev["pitch"])
    programs = {}
    for s, notes in pitches.items():
        if s in SYNTHS:
            programs[s] = SYNTH_BASS if median(notes) < BASS_SPLIT_PITCH else SYNTHS[s]
        else:  # "kalimba3", "recorder_tenor_sus" -> "kalimba", "recorder"
            programs[s] = RECORDED[s] if s in RECORDED else RECORDED[re.sub(r"\d+$", "", s.split("_")[0])]
    return programs
