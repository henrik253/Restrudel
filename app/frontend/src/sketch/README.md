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
- The code of the four classical examples was written by hand from free scores,
  most of them from the **Mutopia Project**. No recording is bundled: the sound
  is made in the browser.
- `@strudel/repl` — Strudel, AGPL-3.0, already a dependency of this app.
- `../../public/sketch/thumbs.webp` is made by this page's own drawing code.

## Keeping it in step with the sketch

The 14 modules above `songs.js` are byte-for-byte the files of the working
sketch outside the repository, `page.js` included. `songs.js` replaces the list
of examples that the sketch's own build step wrote into the HTML, and
`strudel.js` is new here. If a module is brought over again, keep that split, so
the two stay comparable with `cmp`.
