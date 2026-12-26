"""Which labels of a song can be heard in its WAV.

A model that is told of a note it cannot hear learns the wrong thing, and a test song
with such a note gives a score that is too low. `render_offline.mjs --report` names every
event that is not in the WAV by its place in the pattern, `extract_labels.mjs` gives the
same number to every label (`i`).
"""


def heard(events, labels, report):
    """(the events that sound, the events that do not). Raises ValueError when the labels and the
    WAV do not come from the same events, which happens with code that rolls dice of its own."""
    silent = {left["i"]: left for left in report["left_out"]}
    same = labels["n_onsets"] == report["events"] and labels["cps"] == report["cps"] and labels["cycles"] == report["cycles"]
    if not same or any(e["i"] in silent and abs(e["t"] - silent[e["i"]]["t"]) > 1e-5 for e in labels["events"]):
        raise ValueError("the labels and the WAV do not come from the same events")
    return [e for e in events if e["i"] not in silent], [e for e in events if e["i"] in silent]


def sound_name(event):
    """"RolandTR909 cp", "supersaw"; a note without a sound is Strudel's triangle."""
    return " ".join(x for x in (event.get("bank"), event.get("s", "triangle")) if x)
