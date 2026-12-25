# The test page for the new look

`../../sketch.html` plus these modules are a **second page** next to the app
(`../../index.html`). Nothing here is used by the app, and the app is not changed
by it. Start it with `scripts/try-the-new-frontend.sh`, then open
`http://localhost:5173/sketch.html`.

## What it does

A sheet of paper on a drawing board. Every song draws a figure of its own: rules
read about 25 properties out of its notes and choose one of seven shapes
(flower, skin, frill, knot, star, whirl, scales), the number of petals, the edge
(which follows the melody line), the colours (from the key) and the movement.
While a song plays, every step of about two seconds leaves a ring that grows
outwards. **The same song always draws the same picture** — nothing is random.

The page also carries the animation for the time a conversion takes, and, behind
the "Strudel editor" button, Strudel's own editor on the code of the song.

## The modules, in the order they may use each other

| file | what it holds |
| --- | --- |
| `shapes.js` | the formulas of the seven figures, as maths and as GLSL |
| `traits.js` | which figure and which numbers a song gets |
| `look.js` | shape, colours and movement of one song |
| `examples.js` | the five songs a visitor can try (code written by hand) |
| `lace.js` | the rings, strands and pearls around the figure |
| `music.js` | a score becomes a list of notes with times; the player |
| `rose.js` | the drawing itself (WebGL, with a 2D fallback) |
| `letters.js` | letters drawn with a pen |
| `marks.js` | pencil, ink and water colour |
| `scribble.js` | the sketched lines |
| `forms.js` | the shapes of the waiting animation |
| `write.js` | notes become Strudel code, with the place of every note in it |
| `hear.js` | the small listener that finds notes in a recording in the browser |
| `page.js` | the page: scenes, the tool, the player, the scrolling |
| `songs.js` | builds the row of examples (runs before `page.js`) |
| `strudel.js` | `@strudel/repl` behind the "Strudel editor" button |
| `main.js` | the start: `songs.js`, `strudel.js`, `page.js`, in that order |

No library is imported by any of them. `@strudel/repl` is loaded only when the
button is pressed, as a separate chunk, the same package the app uses.

## Of other people

- Fonts **Gidole** (Andreas Larsen / The Gidole Project Authors) and
  **Share Tech Mono** (Carrois Apostrophe, Ralph du Carrois), both under the
  SIL Open Font License 1.1, loaded from Google Fonts
  (`fonts.google.com/specimen/Gidole`, `fonts.google.com/specimen/Share+Tech+Mono`).
  The page falls back to system fonts without the internet.
- The code of the four classical examples was written by hand and compared note
  by note with these editions of the **Mutopia Project**. All four are marked
  "Public Domain" there (looked up on 2026-12-24):
  - Für Elise: [no. 931](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=931), typeset by Stelios Samelis from Breitkopf & Härtel, 1888
  - In the Hall of the Mountain King: [no. 1888](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1888), typeset by Coyau from The University Society, 1918
  - Rondo alla Turca: [no. 108](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=108), typeset by Rune Zedeler and Chris Sawer
  - Gymnopédie No. 1: [no. 37](https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=37), typeset by Evin Robertson from the Dover edition
- *Open Window* is our own. No recording is bundled: the sound is made in the browser.
- `@strudel/repl` — Strudel, AGPL-3.0, already a dependency of this app.
- `../../public/sketch/thumbs.webp` is made by this page's own drawing code.

## Changing it

This folder is the source. The page began as a one-file sketch outside the
repository; a copy that somebody still has there is made from these files, never
the other way round.

- The rules that turn a song into a figure are in `traits.js` and `look.js`.
  A change there changes the picture of every song, so look at several songs
  before and after it.
- `../../public/sketch/thumbs.webp` holds the small figures of the examples.
  Make it again when the figures change.
- `/sketch.html` is part of the build, so a deploy puts it online. No page links
  to it.
