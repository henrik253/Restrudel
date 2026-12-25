// main.js: the script of the start page (index.html), the one on paper.
// The order matters. songs.js fills the row of examples, so the buttons exist when page.js
// starts looking for them; with-server.ts says who turns a song into code; page.js is the
// page itself and begins to draw as soon as it is evaluated.
//
// Below page.js: shapes, traits, look, lace, music, rose, letters, marks, scribble, forms (the
// drawing), examples, write (the examples and their code), converter, server, score, lead (a
// song of one's own), ask, tempo, speed, changes, strokes (changing its code), slips, details
// (More and Details), editor and rack (Strudel's editor). The only library is Strudel, and it is
// fetched when somebody needs it.
import './songs.js';
import './with-server.ts';
import './page.js';
