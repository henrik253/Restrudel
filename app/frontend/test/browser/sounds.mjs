// sounds.mjs — writes down which sounds the page has. The server cannot hear, but a note
// with any other sound is silent, and with this list it knows that
// (app/backend/src/score/notes.mjs).
//
// To be done again after every update of @strudel/repl, with the page running (see
// README.md; no backend is needed) and the network, where the sounds come from:
//
//   app/frontend/test/browser/run.sh sounds && node app/frontend/test/browser/sounds.mjs
//
// Environment: OUT_DIR, as for run.sh.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const here = new URL('.', import.meta.url).pathname;
const { ok, steps } = JSON.parse(readFileSync(join(resolve(process.env.OUT_DIR ?? join(here, 'out')), 'sounds.json'), 'utf8'));
const line = steps.findLast((step) => step.startsWith('run ')) ?? '';
if (!ok || !line) throw new Error('The run "sounds" has not worked.');
const kinds = JSON.parse(line.slice(line.indexOf(' -> ') + 4));
delete kinds.input; // "bus" makes no sound of its own

const { version } = JSON.parse(readFileSync(join(here, '../../node_modules/@strudel/repl/package.json'), 'utf8'));
const list = {
  about: `The sounds of the page, by kind: what Strudel's editor (@strudel/repl ${version}) has loaded when it is there. Written by app/frontend/test/browser/sounds.mjs.`,
  ...Object.fromEntries(Object.keys(kinds).sort().map((kind) => [kind, kinds[kind].filter((name) => !name.startsWith('_')).sort().join(' ')])),
};
writeFileSync(join(here, '../../../backend/src/score/sounds.json'), `${JSON.stringify(list, null, 2)}\n`);
console.log(Object.entries(kinds).map(([kind, names]) => `${kind}: ${names.length}`).join(', '));
