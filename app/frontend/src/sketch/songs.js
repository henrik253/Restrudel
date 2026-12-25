// songs.js: the row of examples under the tool.
// Every example shows the figure of its own song, so the row is built from the songs themselves.
// This runs before page.js, which looks for the [data-piece] buttons when it starts.
import { SONGS } from './examples.js';
import { song } from './music.js';
import { tint } from './rose.js';

const list = document.getElementById('songs');
if (list && !list.children.length) {
  for (const [k, [id, piece]] of Object.entries(SONGS).entries()) {
    const hues = song(id).look.hues;
    const li = document.createElement('li');
    li.style.setProperty('--k', String(k));
    li.style.setProperty('--pigment', tint((hues[0] + hues[1]) / 2, 0.8, 0.1));
    const pick = document.createElement('button');
    pick.className = 'pick';
    pick.type = 'button';
    pick.dataset.piece = id;
    const rose = document.createElement('span');
    rose.className = 'rose';
    const name = document.createElement('b');
    name.textContent = piece.short;
    pick.append(rose, name);
    li.append(pick);
    list.append(li);
  }
}
