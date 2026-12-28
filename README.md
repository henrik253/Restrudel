# Restrudel

### Turn a song into code you can play: [restrudel.tech](https://restrudel.tech)

[![The start page: a sheet of paper on which a song has drawn its picture](app/frontend/public/card.jpg)](https://restrudel.tech)

Mark up to ten seconds of a song. Choose a file, or press *Listen* and let the song
play on another device next to yours. Restrudel writes down the notes and gives them
back as a short program in [Strudel](https://strudel.cc), a language for playing
music with code. You hear it at once, change it by hand or in words ("darker bass,
softer drums"), and every song draws a picture of its own while it plays.

No song at hand? Look for a piece you know: 3,848 openings of old scores, from Für
Elise to pieces that few people know, open as code at once.

> **Beta.** You get a sketch to play with, not a faithful copy of the song.

## How it works

![Four steps. 1: you mark up to ten seconds, in the browser. 2: a model writes down the notes, on a graphics card that runs only when needed; it is YourMT3+, trained further on synthesizers. 3: the notes become code, on the server; a converter writes it, Claude makes it readable, and a sandbox runs it before you get it. 4: the page plays and draws it, in the browser. A piece from the library of 3,848 free scores goes straight to step 3, in the page itself.](docs/assets/how-it-works.png)

What is behind it:

- **A model that has heard synthesizers.** Models that write down music have learned
  from recordings of instruments, and they fail on electronic music. This one was
  trained further on songs rendered from Strudel code, on chip music and on many
  more synthesizer sounds. The numbers are below.
- **Code by a language model is never trusted.** It runs first in a sandbox: a
  JavaScript engine compiled to WebAssembly, without files, network or environment,
  in a child process without permissions ([app/backend/src/sandbox](app/backend/src/sandbox)).
  Then a program compares it with the converter's own version, note for note
  ([notes.mjs](app/backend/src/score/notes.mjs)). With one wrong, missing or silent note
  the language model has to correct it, and if that fails, you get the converter's version.
- **Nothing gets lost.** A conversion survives a reload, a locked phone and a restart
  of the server. The graphics card is asked for the job it already has, not for a new
  one ([store.mjs](app/backend/src/store.mjs)).
- **A search without a server.** The page finds a piece by title, composer or nickname,
  forgives typing mistakes, and writes the code itself, note for note
  ([library](library)).
- **Pictures that are computed, not chosen.** Rules read about 25 properties of the
  notes and set the shape, its petals, colours and movement. The same song always
  draws the same picture ([app/frontend/src/sketch](app/frontend/src/sketch)).

## Does the fine-tuning work?

The base model transcribes acoustic instruments well, and collapses on
synthesizers. Fine-tuning on synthetic Strudel renders, real chiptune, and
timbre-coverage augmentation fixes exactly that:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/benchmark_dark.png">
  <img alt="Dumbbell chart of multi-instrument note F1, base YourMT3+ versus the Restrudel v2mix fine-tune: real Strudel songs 0.21 to 0.46 (+0.26), synthetic Strudel 0.11 to 0.42 (+0.31), NES-MDB chiptune 0.07 to 0.61 (+0.54). All test sets are leak-free and held out." src="docs/assets/benchmark_light.png">
</picture>

The gains hold on **real songs by held-out artists** and on an **external
dataset the model never saw**, and they are reproducible: a second training
seed lands within ±0.02 on every number.

One limit, found later: 43 % of the labelled notes in the real test songs made no
sound, because our player left them out without a word. Both models heard the same
audio, so the comparison stands, but both values are too low. For the next training
the player and the labels are repaired: [what was wrong, in numbers](scripts/dataset/README.md).

## Try it on your own machine

```sh
git clone https://github.com/henrik253/Restrudel.git
cd Restrudel
./scripts/try-the-new-frontend.sh    # needs Node 18 or newer
```

This starts the page alone, without a server and without keys. The search works as on
the website. Your own song stays on your machine: a small listener in the page writes
down its notes, and it misses many that the real model hears. The whole application,
with server and model: [app/README.md](app/README.md).

## Where is what

| | |
| --- | --- |
| [app/frontend](app/frontend) | the page: drawing, player, editor, search |
| [app/backend](app/backend) | the server: jobs, cutting, notes to code, sandbox, limits |
| [app/gpu-worker](app/gpu-worker) | the model on a graphics card (RunPod, paid by the second) |
| [library](library) | how the 3,848 pieces were chosen, and the rules about rights |
| [data_gen](data_gen), [notebooks](notebooks), [scripts](scripts) | training data, fine-tuning, benchmark |
| [docs](docs) | [architecture](docs/application_architecture.md), [roadmap](docs/roadmap.md), [how the model was trained](docs/finetune_strategy_B7.md) |
| [deploy](deploy) | how it runs on a server |

## Built on

[Strudel](https://strudel.cc) ·
[YourMT3+](https://github.com/mimbres/YourMT3) by Sungkyun Chang and others ·
[MIDI-To-Strudel](https://github.com/Emanuel-de-Jong/MIDI-To-Strudel) ·
scores from [PDMX](https://zenodo.org/records/15571083), CC BY 4.0

Restrudel is a project of its own and not part of Strudel. The page plays its code with
Strudel, © Strudel contributors, free software under the
[AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html), without any warranty.

---

<sub>Master's project by Henrik Flöter</sub>
