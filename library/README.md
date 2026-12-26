# The library: old pieces to look for

3,848 openings of 2,942 works by 502 composers, from Für Elise to pieces that few
people know. A visitor types "moonlight" or "beeth 5", and the page writes the
Strudel code by itself: no server, no graphics card, no recording.

| where | what |
| --- | --- |
| this folder | the programs and tables that make the files |
| [`app/frontend/public/library/`](../app/frontend/public/library/) | the files that the page loads: notes only, no code |
| [`app/frontend/src/sketch/library.ts`](../app/frontend/src/sketch/library.ts) | finds a piece, opens it, and says what is like it |

The search line of the start page uses it, and so do "Good to start with" and "More like
this". How they work: [`app/frontend/src/sketch/`](../app/frontend/src/sketch/README.md).
Every piece has an address on the site, `/?piece=` and its number in the index.

**Is something here that should not be?** Please
[open an issue](https://github.com/henrik253/Restrudel/issues) with the name of the
piece. It is taken out with the next update of the site.

## Where the notes are from

[PDMX](https://zenodo.org/records/15571083) by Phillip Long, Zachary Novack, Taylor
Berg-Kirkpatrick and Julian McAuley
([paper](https://arxiv.org/abs/2409.10831)), licence
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): 254,077 scores that
volunteers have typed and uploaded. Every one of our pieces was marked by the person
who uploaded it, 3,005 with [CC0](https://creativecommons.org/publicdomain/zero/1.0/)
and 843 with the
[Public Domain Mark](https://creativecommons.org/publicdomain/mark/1.0/). The score
of a piece knows the address of the original (`source` in `library.ts`).

What we have changed: a few bars instead of the whole piece, at most six lines,
no grace notes, cleaner titles.

## The free label is not enough

People also mark songs of today as CC0: a hit of 2019 is in PDMX three times. Others
have marked what they had copied from somebody else. So a piece has to pass all of this
(`choose.py`, `read.py`, `composers.tsv`, `pieces.tsv`):

1. Its composer stands in `composers.tsv`, 654 spellings of 561 names, read one by
   one. **Everybody in it died in 1930 or earlier.** Elgar, Holst, Ravel and
   Rachmaninoff died later and are missing, and so are traditional songs, because no
   composer says how old they are.
2. PDMX knows of no conflict about the licence, the uploader does not say that the
   piece is his own, and it is no double.
3. Title and composer name no arranger and say nothing of "version" or "cover", in
   any language. A few arrangements stay that are nearly as old as the pieces, for
   example those by Liszt (`OLD_ARRANGEMENTS` in `choose.py`).
4. At least ten people have opened it, or somebody has rated it.
5. **Nobody claims rights in it:** the score does not say "© 2012" or "All rights
   reserved", and its description names no other licence.
6. **It is no edition with a licence of its own.** One account has the choir scores of
   the Choral Public Domain Library, 2,396 of those that had passed so far. The music
   is as old as the rest, but every edition there has a licence of its own, and some
   allow only a part of what CC0 allows. Of these only the ones are here that say in
   the score that they are free. (`CHOIRS` in `read.py`.)
7. **The file holds the score that its label names.** In PDMX these do not always
   belong together: under the name of Albinoni there was a jazz piece of 1936. Its
   table knows how many bars and which key a score has. When both differ from the
   file, the piece is left out (`mixed_up` in `read.py`).
8. It is not struck. 1,098 pieces have a line of their own in `pieces.tsv`: the 200
   that most people have opened, all that are recommended, and others that needed a
   better title or beginning. 187 are struck, each with its reason: versions by
   somebody who is not the uploader or died after 1930, copies of printed editions of
   today, works that were first printed after 1930, music of films and games under an
   old name, single parts of an orchestra. When only the composer was wrong, the table
   names the right one: the famous Minuet in G is by Petzold and not by Bach.

This is a careful choice and no lawyer's opinion. The tables were written and the
pieces read by an AI agent, not by a person. When a work was first printed, PDMX does
not know; those that were recognised are struck.

## From a score to a few bars

`musicxml.py` reads a score: the pitches that sound (a clarinet is written higher),
tied notes as one, every staff as a line of its own with a hand or an instrument.
`openings.py` chooses the bars:

- 4 to 16 bars, about 26 seconds at most, in one meter, up to a repeat sign or a
  double bar when there is one;
- not the empty bars before the music, and not a long prelude before a singer;
- for 22 melodies that everybody knows and that come later, from where they begin
  (`themes.tsv`, for example Ode to Joy), and for some pieces from a bar that
  somebody has chosen (`from` in `pieces.tsv`);
- the tempo that the score says in numbers, else the one its words mean ("Adagio"),
  else the one of its kind (a waltz, a march);
- an orchestra becomes at most six lines: who plays the same is left out, horns are
  joined with horns, then brass with brass.

### Are the notes right?

Every score of PDMX is there twice, as MusicXML and as MIDI. `read.py` compares
them: at least 98 of 100 notes of the chosen bars must have the same pitch at the
same time in both files, or all but two in a short passage. An ornament may come a
little later. **In 3,801 of the 3,848 pieces every note is at the same moment in both
files.**

| 6,605 pieces were chosen by the points 1 to 4, and left out were | |
| --- | --- |
| somebody claims rights in it (5) | 36 |
| an edition with a licence of its own (6) | 2,396 |
| the file holds another score than its label says (7) | 13 |
| struck in `pieces.tsv` (8) | 187 |
| no four bars in one meter | 46 |
| hardly any notes | 7 |
| the notes of the two files do not agree | 72 |
| **in the library** | **3,848** |

And does the code play them? `check.mjs` opened **all 3,848 pieces** as the page
does and asked Strudel what it plays: in every one it plays exactly the notes of the
score, each at its moment.

## Finding a piece

`library.ts` looks at titles, composers, instruments and other names
(`nicknames.tsv`: "Moonlight", "Raindrop", "Elvira Madigan", also in German, Spanish
and French). The words may stand in any order, their ends may be missing, and when
nothing fits, one letter may be wrong. Views do not say which works everybody
knows, so `nicknames.tsv` also says that (1 or 2 in `fame`).

Several scores of one work count as versions of it (`works.mjs`): the same name, or
the same melody in any key, but never two different numbers of a catalogue. The best
liked one comes first: views, ratings, and what was read and found good.

**Similar pieces** (six for each) are near to it in what one hears first: notes in a
second, tempo, major or minor, height, how even the rhythm is, how full the chords
are, long or short notes, leaps, voices or none, the instruments, and the years of
the composer. Never the same work, never two with the same name, at most two of one
composer, and rather one that many people liked. A piece that stands in many lists
already steps back.

**Recommendations** are eight pieces for a day, the same for everybody: a hand of
cards from the 184 that were read and found good (`tip` in `pieces.tsv`). After
23 days it begins again.

## The files

| file | size | what is in it |
| --- | --- | --- |
| `index.json` | about 150 KB | all pieces, best liked first, one column for each thing: title, composer, work, meter, tempo, key, and the figure that the page draws |
| `tips.json` | 11 KB | the same columns for the recommendations, and how many pieces there are: this much needs no index |
| `0.json` to `32.json` | about 30 KB each | the notes of about 120 pieces each, and the six similar ones |

Packed as they travel. All together they are 5.7 MB on the disk. Please write them
only when there is a reason: every version stays in the history of Git for ever. The
drawing of a piece is computed here (`look.js`), so after a change of that file the
index has to be built again; a test says so.

The files belong together: the index says where the notes of a piece stand. A page
that was open during an update has the old index and gets the new notes. It sees that
from the number that stands with the notes, and loads everything anew.

## Build it again

Needs Python 3.9 or later, Node 24, `npm ci` in `app/frontend`, and `PDMX.csv`
(225 MB) from the address above. `WORK` is a folder outside the repository that grows
to 400 MB. The same input gives the same files.

```bash
python3 library/choose.py PDMX.csv WORK   # which pieces: WORK/rows.jsonl
python3 library/fetch.py WORK             # their scores; loads 2.3 GB and stores what is needed
python3 library/read.py WORK              # the bars: WORK/scores.jsonl, 15 minutes, later only what has changed
node library/build.mjs WORK               # the files of the page, a minute
node library/check.mjs WORK               # every piece against Strudel, 10 minutes, later only what has changed
```

Tests: `python3 library/test_library.py`, `node --test library/library.test.mjs`, and
`library` among the tests of `app/frontend`.

**To strike a piece,** write a line into `pieces.tsv` with its number and the reason
in the last column, then run `build.mjs`. The other columns: a better title, the real
composer, the bar to begin with (`12:3` is the third beat of bar 12), how many bars,
how fast, and `yes` for a recommendation. After a change of these run `read.py` first.
The number of a piece is `id` in the index.

## What is not good yet

- Some famous places are missing: the love theme of Romeo and Juliet, the fast part
  of the second Hungarian Rhapsody. These pieces begin at their beginning.
- Some versions have few instruments, because they were written for a school choir or
  for four clarinets.
- Nobody has listened to them. The notes were compared with a second file, and the
  famous pieces were read; how they sound was not checked.
- An accompaniment without its melody can still be among the less known pieces. The
  ones that were found are struck.
- PDMX does not say in which year a piece was written, only when its composer lived.
- There is less choir music than anybody would expect, see point 6 above.
