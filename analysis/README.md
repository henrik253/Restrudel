# analysis

Corpus sound-distribution analysis (roadmap Phase 1).

The analysis lives in the notebook
[`../notebooks/01_strudel_corpus_analysis.ipynb`](../notebooks/01_strudel_corpus_analysis.ipynb):
it loads the Strudel pattern corpus from `corpus/github/` (git submodules),
extracts 855+ unique pattern snippets, and produces statistics + plots for every
kind of Strudel element — synths, drums/samples, drum-machine banks,
transformations/functions (categorized), mini-notation features, and pattern
complexity. Markdown cells document the method and the takeaways for generation.

Run it top-to-bottom in Jupyter/Colab. Figures are also saved to `out/` for use
in docs/PRs. The findings drive distribution-weighted generation in `data_gen/`.
See [../docs/roadmap.md](../docs/roadmap.md).

## A phone in a room

"Listen" on the start page records with a phone what plays on another device. The
model has heard clean files only, so nobody knows yet how much of a song it loses
that way. [`phone_in_a_room.py`](phone_in_a_room.py) makes such recordings out of
clean ones, through the speaker of a laptop (nothing below 150 Hz), a room (0.4 s),
some noise (25 dB below the song) and the microphone of a phone (up to 8 kHz). Every
note stays where it is, so songs with known notes can be scored twice:

```
python analysis/phone_in_a_room.py strudel_test_file_list.json \
    strudelroom_test_file_list.json --songs 20
```

The new list has the same notes and the recordings from the room; the usual
evaluation on both lists says what the room costs. That needs the model and a graphics
card, and has not been done yet. The numbers for the speaker, the room and the noise
are typical ones, not measured ones.

Test: `python analysis/test_phone_in_a_room.py` (numpy and scipy).
