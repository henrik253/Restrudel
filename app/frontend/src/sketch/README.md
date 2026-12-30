# The start page, on paper

`../../index.html` plus these modules are the **start page**. It converts songs
with the same server and the same rules (`../lib/`) as the earlier page, the React
app in `../App.tsx`, which is still there at `/classic.html`. The earlier page does
not use anything from here.

Two ways to open it:

- `scripts/try-the-new-frontend.sh`, then `http://localhost:5173/`.
  No server is needed: a small listener in the page writes the code of your own
  song (`ALONE=1`). It misses many notes.
- With a backend on port 8787 (see `app/README.md`): `npm run dev`, same address.

On the website it is at `/`. Until December 2026 it was a test page at
`/sketch.html`; that address leads here too, because the server answers every
address it does not know with this page.

## What it does

A sheet of paper on a drawing board. Every song draws a figure of its own: rules
read about 25 properties out of its notes and choose one of seven shapes
(flower, skin, frill, knot, star, whirl, scales), the number of petals, the edge
(which follows the melody line), the colours (from the key) and the movement.
While a song plays, every step of about two seconds leaves a ring that grows
outwards, down to the small figures of "More like this": these have clean paper.
**The same notes always draw the same picture** — nothing is random. Two parts of
one song can look different.

Nobody needs a song of their own to begin. The search line knows
[3,848 old pieces](../../../../library/README.md): somebody types "moonlight" or
"beeth 5", or takes one of the eight small figures below. A piece opens at once,
without a converter. Its figure grows, its code writes itself, and below stand six
pieces that are like it. It has an address that one can keep and send to somebody,
`/?piece=5300478`. What somebody types is looked up in the browser, and nothing of it
is sent or stored. A song of one's own that is still kept stays where it is meanwhile.

A song of your own is a file, or what the page hears. It goes through four steps:
`home` (choose it), `pick` (mark a part), `fold` (the converter works, and the sheet
folds; as soon as the notes are known it folds into the drawing of this song, also when
the code is still being written) and `play` (the code
stands on the sheet, in Strudel's own editor when there is room for it). The
drawing follows the recording, or the code as it stands there: after every change
the page asks Strudel which notes the code plays now.

The code belongs to the visitor, who can change it in three ways:

- **by typing.** What is typed is kept at once, in this tab, for the hour of the
  song.
- **in words**, in the line below the code. The server changes the text that stands
  on the sheet, not the notes it began with, so nothing that was typed gets lost.
  A marked piece: only that can change. Meanwhile the music goes on and nobody can
  type; then the highlighter shows what is different.
- **by its tempo**, "− 96 +" beside *Play*. That is one number in the code, and
  needs no server.

Every answer of the server is a version of its own, and *Undo* and *Redo* say what
they take away or bring back. The rules for this are in `../lib/versions.ts`,
`../lib/keep.ts` and `../lib/conversion.ts`. What nobody needs for the first try is
behind the words *More* and *Details*.

Without a server there is no language model: the line for words is not there, and
nothing on the page speaks of it.

### When the page listens

*Listen* leads to a step of its own, `hear`, between `home` and `pick`. It opens the
microphone for fifteen seconds while a song plays near the device, without the three
things a browser does to a voice (against echo and noise, and for an even loudness),
because they spoil music. What it has heard is then a file like any other, with its
loudest part marked, and goes the same way. *Details* say what the device did to the
sound. The rules:

- The browser asks for the microphone only after a second press, on a step that says
  what will happen. Whoever cannot have anything converted right now, because the
  money of the day or month is used up, reads that before, and the same sentence
  comes before somebody marks a part of a file.
- The microphone is closed when the ring has closed, on *Stop*, and on every way out:
  another step, another tab, a locked phone, a closed tab. A yes that comes too late
  closes it at once. `microphone.ts` has one place that ends it all, and it closes
  the microphone first.
- What it has heard stays in the browser until somebody turns a part of it into code,
  like every other file.
- No microphone, no https, a refusal, silence: one sentence each, and the file is
  always the other way.

### When the library is loaded

The page does not wait for it. The search line itself is part of the page
(`finder.js`). What it needs comes right after the page (`shelf.js`), together with
the eight pieces to start with (`tips.json`, 11 KB). The index (150 KB) comes when
somebody touches the search line, or when nobody has done anything for two seconds,
and the notes come when a piece is opened (one file of about 30 KB). The index
knows the figure of every piece, so the drawing begins before the notes are here,
and nothing of it is worked out a second time when they are.

The buttons come before the drawing. When the page opens, everything one can press
works first. The paper, the pencil lines and the colours are made after that, in
pieces, and between two of them the page can answer a finger (the end of `page.js`).

If one of these does not arrive, the page says what is missing, offers "Try again",
and everything else works.

## The modules, in the order they may use each other

| file | what it holds |
| --- | --- |
| `shapes.js` | the formulas of the seven figures, as maths and as GLSL |
| `traits.js` | which figure and which numbers a song gets |
| `look.js` | shape, colours and movement of one song |
| `examples.js` | five songs whose code was written by hand: the story shows them, and the search line finds four of them |
| `lace.js` | the rings, strands and pearls around the figure |
| `music.js` | a score becomes a list of notes with times; the player |
| `rose.js` | the drawing itself (WebGL, with a 2D fallback) |
| `letters.js` | letters drawn with a pen |
| `marks.js` | pencil, ink and water colour |
| `scribble.js` | the sketched lines |
| `forms.js` | the shapes of the waiting animation |
| `verse.js` | a finished code as the page shows it, note by note, and what "Faster", "Backwards" and "Synth" change in it |
| `write.js`, `write.d.ts` | notes become Strudel code, with the place of every note in it. Loaded with the library. The server writes with it, too |
| `lead.ts` | which tones are the melody |
| `score.ts` | the converter's result as a song this page can draw and follow |
| `library.ts` | finds one of the free scores in `../../public/library/`, opens it, and says what is like it |
| `hand.js` | the four works that are there twice, as a score of the library and in `examples.js`, with the numbers of their figures |
| `pieces.js` | the library as the page uses it: `library.ts`, and of these four works the one by hand first |
| `address.ts` | the address of a piece, and what stands on the tab of the browser |
| `words.ts` | names as short as people say them ("Winter Wind Étude"), and how many pieces fit |
| `small.js` | the small figure of a piece, drawn by the processor with the formulas of `shapes.js` |
| `tempo.ts` | the tempo line of a code: read it, change it, put one in |
| `changes.ts` | which words of a code are different from the one before |
| `details.ts` | how a code came about, in words |
| `editor.ts` | Strudel's own editor: write, read, play, light up notes |
| `rack.js` | the big window for that editor |
| `strokes.js` | the strokes of the highlighter, and of the pencil over a marked piece |
| `ask.js` | the line below the code: the field for words, what became of them, *Undo* and *Redo* |
| `speed.js` | the two buttons for the tempo, also when somebody keeps one pressed |
| `slips.js` | the slips of paper behind *More* and *Details* |
| `converter.ts` | what the page knows about whoever turns a song into code |
| `server.ts` | the Restrudel server as the converter, through `../lib/conversion.ts` |
| `hear.js`, `listener.js` | the small listener as the converter, without a server |
| `shelf.js` | the rows below the search line, "Good to start with" and "More like this". Loaded after the page |
| `finder.js` | the search line: what somebody does there, and when the library is loaded |
| `microphone.ts` | the microphone: when it is open, that it is closed again, and why there is no song. What it has heard as a WAV file, and its loudest part |
| `tape.js` | takes the sound from the microphone, in a thread of its own |
| `ring.js` | the ring that closes while the page listens |
| `ear.js` | the step in which it listens: the sentences and the buttons |
| `page.js` | the page: scenes, the tool, the player, the scrolling |
| `page.css` | how the page looks: colours, spaces, the paper, every size of screen |
| `with-server.ts` or `alone.js` | says which converter and which editor `page.js` gets |
| `main.js` | the start: `with-server.ts`, then `page.js` |

### What a score is

The modules hand a song to each other as a *score*:

```js
{
  title: 'Turkish March', by: 'Wolfgang Amadeus Mozart',  // by may be empty
  bars: 8,     // length of the loop
  beat: 2,     // beats in one bar: 4 for 4/4, 3 for 3/4, 1.5 for 3/8, 2 for 6/8 counted in two
  bpm: 122,    // beats in a minute
  rounds: 4,   // how often the loop is played
  notes: [[start, length, pitch, loudness, melody, voice, ...spots], ...],
  code: '...', spots: [from, to, from, to, ...],          // added by write.js

  // only a score with lines of its own, from the library:
  lines: [{ name: 'right hand', sound: 'piano' }, ...],   // the hands or instruments, at most six
  line: [0, 1, ...],                                      // for every note the number of its line
  fifths: -3,                                             // the key that is printed: 1, 2 ... sharps, -1, -2 ... flats
}
```

- `start` and `length` are whole numbers, in hundredths of a beat, counted from
  the beginning of the loop. The notes are sorted by start, then by pitch.
- `pitch` is the MIDI number (60 is middle C). Drums are negative: -1 bass drum,
  -2 snare, -3 closed hi-hat, -4 open hi-hat, -5 clap, -6 rim, -7 tom, -8 cymbal.
- `loudness` goes from 1 to 100. `melody` is 1 for the line one would sing, else 0.
- `voice`: 0 melody, 1 chords and middle voices, 2 bass, 3 drums. In the four classical
  songs whose code was written by hand it is always 0.
- `spots` says which parts of the code belong to a note: numbers of the pairs in
  the `spots` of the whole score.
- With `lines` the code has one line of music for every hand or instrument instead of
  melody, chords and bass. `voice` and `melody` say the same as without them: the
  drawing and the player need them.

The only library is `@strudel/repl`, a separate chunk that is loaded when a song
is being converted or the "Strudel editor" button is pressed. The tests are in
`../../test/`: `score`, `write`, `look`, `library`, `finder`, `tempo`, `changes`,
`details`, `microphone` and `paper_server` for these modules, `versions`, `keep` and
`conversion` for the rules, and the runs `paper-*` in `browser/` for the whole page.

## Of other people

- Fonts **Gidole** (Andreas Larsen / The Gidole Project Authors) and
  **Share Tech Mono** (Carrois Apostrophe, Ralph du Carrois), both under the
  SIL Open Font License 1.1. They are part of the site (`fonts.css`, packages
  `@fontsource/gidole` and `@fontsource/share-tech-mono`), so opening the page asks
  no other server for anything.
- The code of four classical pieces was written by hand and compared note
  by note with these editions of the **Mutopia Project**. All four are marked
  "Public Domain" there (looked up on 2026-12-24):
  - Für Elise: [no. 931](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931), typeset by Stelios Samelis from Breitkopf & Härtel, 1888
  - In the Hall of the Mountain King: [no. 1888](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1888), typeset by Coyau from The University Society, 1918
  - Rondo alla Turca: [no. 108](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=108), typeset by Rune Zedeler and Chris Sawer
  - Gymnopédie No. 1: [no. 37](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37), typeset by Evin Robertson from the Dover edition
- *Open Window*, the fifth song in `examples.js`, is our own. The sound of all pieces
  is made in the browser.
- The scores in `../../public/library/` are from
  [PDMX](https://zenodo.org/records/15571083) (Long, Novack, Berg-Kirkpatrick,
  McAuley), CC BY 4.0. Which ones, and why those:
  [`library/README.md`](../../../../library/README.md).
- "Take a sample recording" takes the recordings that the earlier page offers as well:
  [`public/examples`](../../public/examples/README.md) says where they come from.
  Without them (a page that may not load anything) the browser makes one itself.
- `@strudel/repl` — Strudel, AGPL-3.0, already a dependency of this app.

## Changing it

This folder is the source. The page began as a one-file sketch outside the
repository; a copy that somebody still has there is made from these files, never
the other way round.

- The rules that turn a song into a figure are in `traits.js` and `look.js`.
  A change there changes the picture of every song, so look at several songs
  before and after it.
  The figures of the library stand in its index, so build that again as well
  (`library/build.mjs`); the test `library` fails until then.
- The small figures (`small.js`) are drawn on the spot, with the formulas of
  `shapes.js` but without `rose.js`. After a change of one of these look at both: a
  small figure and the large one of the same piece should be one and the same.
- `../../public/card.jpg` is what others see when somebody sends the address: this
  page at 1200 x 630 while Für Elise plays on the whole sheet, with a slip of paper
  for the name. `icon.svg`, and `icon.png` for the home screen of a phone, are a
  flower with seven petals.
- The files are formatted with Prettier; the settings are in
  `../../.prettierrc.json`. In `app/frontend`:
  `npx prettier@3 --write index.html "src/sketch/*.{js,ts,css}"`.
