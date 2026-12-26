#!/usr/bin/env node
// check.mjs: opens every piece as the page does and asks Strudel what its code plays.
//
//     node library/check.mjs WORK
//
// Takes about ten minutes. WORK/checked.jsonl keeps what is done, one line for each piece: after a break, or when only
// some pieces have changed, it goes on with the others. At the end it says which pieces are wrong, and how long the code
// took to write.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { library } from '../app/frontend/src/sketch/library.ts';
import { wrongIn } from '../app/frontend/test/plays.ts';

const [work] = process.argv.slice(2);
if (!work) {
  console.error('node library/check.mjs WORK');
  process.exit(1);
}
const FILES = new URL('../app/frontend/public/library/', import.meta.url),
  DONE = `${work}/checked.jsonl`,
  get = async (name) => JSON.parse(readFileSync(new URL(name, FILES), 'utf8'));
const done = new Map(
  existsSync(DONE) ? readFileSync(DONE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((o) => [o.id, o]) : [],
);
const { id: ids } = await get('index.json'),
  lib = library(get),
  say = console.log;
console.log = () => {}; // Strudel says something about every code

let now = 0;
for (const id of ids) {
  const t = performance.now(),
    s = await lib.open(id),
    ms = +(performance.now() - t).toFixed(1),
    hash = createHash('sha1').update(JSON.stringify([s.code, s.notes.map((n) => n.slice(0, 3))])).digest('base64');
  if (done.get(id)?.hash === hash) continue;
  const wrong = await wrongIn(s).catch((e) => `Strudel cannot read it: ${e.message}`),
    one = { id, hash, ms, signs: s.code.length, notes: s.notes.length, wrong };
  done.set(id, one);
  appendFileSync(DONE, `${JSON.stringify(one)}\n`);
  if (++now % 500 === 0) say(`${now} checked`);
}
const all = ids.map((id) => done.get(id)),
  wrong = all.filter((o) => o.wrong),
  middle = (f) => all.map(f).sort((a, b) => a - b)[all.length >> 1];
writeFileSync(DONE, `${all.map((o) => JSON.stringify(o)).join('\n')}\n`); // the ones that are gone go
say(`${all.length} pieces, ${all.length - wrong.length} play exactly their notes; ${now} checked now`);
for (const o of wrong) say(`  ${o.id}: ${o.wrong}`);
const slow = [...all].sort((a, b) => b.ms - a.ms).slice(0, 5);
say(`from file to code: half of them in ${middle((o) => o.ms)} ms; the slowest: ${slow.map((o) => `${o.id} ${o.ms} ms`).join(', ')}`);
say(`code: half of them have less than ${middle((o) => o.signs)} signs; notes: less than ${middle((o) => o.notes)}`);
