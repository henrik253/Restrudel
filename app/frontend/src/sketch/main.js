// main.js: the start of the test page for the new look (sketch.html).
// The order matters. songs.js fills the row of examples, so the buttons exist when page.js
// starts looking for them; strudel.js hangs itself on the two "Strudel editor" buttons;
// page.js is the page itself and begins to draw as soon as it is evaluated.
//
// Everything below page.js is plain ES modules without a library: shapes, traits, look, lace,
// examples, music, rose, letters, marks, scribble, forms, write, hear.
import './songs.js';
import './strudel.js';
import './page.js';
