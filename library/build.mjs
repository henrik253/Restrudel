#!/usr/bin/env node
// build.mjs: makes the files that the page loads: app/frontend/public/library/index.json and the notes beside it.
//
//     node library/build.mjs WORK [--dry]
//
// reads WORK/rows.jsonl (choose.py), WORK/scores.jsonl (read.py), WORK/sources.jsonl (fetch.py) and the tables in this
// folder. The same input gives the same files. --dry writes nothing and only counts.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { look } from '../app/frontend/src/sketch/look.js';
import { titleOf } from './titles.mjs';
import { keyOf, voicesOf } from './voices.mjs';
import { feel, forWhom, liked, sameWorks, similar } from './works.mjs';

const HERE = new URL('.', import.meta.url),
  OUT = new URL('../app/frontend/public/library/', HERE);
const FILE = 36_000; // bytes, packed, that a file of notes may have
const SOUNDING = 40; // seconds a piece should at least play: so often it is repeated

const [work, ...flags] = process.argv.slice(2);
if (!work) {
  console.error('node library/build.mjs WORK [--dry]');
  process.exit(1);
}
const lines = (name) => readFileSync(`${work}/${name}`, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
const table = (name) => {
  const [head, ...rows] = readFileSync(new URL(name, HERE), 'utf8').trimEnd().split('\n');
  const keys = head.split('\t');
  return rows.map((r) => Object.fromEntries(r.split('\t').map((x, i) => [keys[i], x])));
};

/** A score as the page plays it, without its code. */
export function scoreOf(o, title, by) {
  const voice = voicesOf(o);
  const seconds = (o.bars * o.beat * 60) / o.bpm;
  return {
    title,
    by,
    bars: o.bars,
    beat: o.beat,
    bpm: o.bpm,
    rounds: Math.max(2, Math.min(8, Math.ceil(SOUNDING / seconds))),
    fifths: o.fifths,
    ...keyOf(o, title),
    lines: o.lines,
    line: o.notes.map((n) => n[4]),
    notes: o.notes.map(([at, long, p, loud], i) => [at, long, p, loud, voice[i] === 0 ? 1 : 0, voice[i]]),
  };
}

/** [73, 73, 73, 40] -> [73, 3, 40, 1] */
const runs = (list) => {
  const out = [];
  for (const x of list)
    if (out.length && out.at(-2) === x) out[out.length - 1]++;
    else out.push(x, 1);
  return out;
};

/** The notes of a line as five lists: how far after the one before, how long, how much higher, how loud, which voice. */
function packed(score) {
  return score.lines.map((_, k) => {
    const mine = score.notes.filter((_, i) => score.line[i] === k);
    return [
      runs(mine.map((n, i) => n[0] - (mine[i - 1]?.[0] ?? 0))),
      runs(mine.map((n) => n[1])),
      mine.map((n, i) => n[2] - (mine[i - 1]?.[2] ?? 60)),
      runs(mine.map((n) => n[3])),
      runs(mine.map((n) => n[5])),
    ];
  });
}

/** The figure of a score and what it measures. That takes a while, so it is kept in WORK/figures.jsonl. */
const FIGURES = `${work}/figures.jsonl`,
  known = new Map(existsSync(FIGURES) ? lines('figures.jsonl') : []);
function figureOf(score) {
  const { bars, beat, bpm, key, minor, notes } = score,
    hash = createHash('sha1').update(JSON.stringify([bars, beat, bpm, key, minor, notes])).digest('base64');
  if (!known.has(hash)) {
    const { kind, p, hues, a, traits: t } = look(score),
      keep = (o, names) => Object.fromEntries(names.map((n) => [n, +o[n].toFixed(4)]));
    known.set(hash, {
      kind,
      p,
      hues,
      numbers: [a.q, a.e, a.d],
      traits: { minor, ...keep(t, ['pitched', 'middle', 'again', 'triple', 'poly', 'hold', 'leaps']) },
    });
    appendFileSync(FIGURES, `${JSON.stringify([hash, known.get(hash)])}\n`);
  }
  return known.get(hash);
}

const rows = lines('rows.jsonl'),
  read = new Map(lines('scores.jsonl').map((o) => [o.id, o])),
  hand = new Map(table('pieces.tsv').map((r) => [r.id, r])),
  user = new Map(lines('sources.jsonl').map((r) => [r.id, r.user])); // who uploaded it: the link to a score needs it

const pieces = [],
  left = {};
const leave = (why) => (left[why] = (left[why] ?? 0) + 1);
for (const row of rows) {
  const mine = hand.get(row.id),
    o = read.get(row.id);
  if (mine?.strike) leave('struck by hand');
  else if (!o) leave('not read');
  else if (!o.notes) leave(o.why.replace(/[\d.]+%/, 'N%').replace(/\d+/g, 'N'));
  else {
    const title = mine?.title || titleOf(row, o.credits);
    const score = scoreOf(o, title, row.composer),
      figure = figureOf(score);
    pieces.push({
      id: row.id,
      title,
      by: row.composer,
      born: row.born,
      died: row.died,
      work: row.work,
      subtitle: row.subtitle,
      meter: o.meter,
      score,
      traits: figure.traits,
      figure,
      whom: forWhom(o.lines),
      liked: liked(row) + (mine?.title ? 0.1 : 0),
    });
  }
}
// ---- the same work: the best version first
const root = sameWorks(pieces);
pieces.forEach((p, i) => (p.work2 = root[i]));
const groups = Map.groupBy(pieces, (p) => p.work2);
for (const g of groups.values()) {
  // one line of a piece for several is not the best version of it
  const full = g.some((p) => p.traits.poly > 1.6);
  for (const p of g) if (full && p.traits.poly < 1.25) p.liked -= 0.7;
}
pieces.sort((a, b) => b.liked - a.liked || a.id - b.id);
const place = new Map();
for (const p of pieces) if (!place.has(p.work2)) place.set(p.work2, place.size);
for (const p of pieces) {
  p.work2 = place.get(p.work2);
  p.feel = feel(p);
}
const more = similar(pieces.map((p) => ({ ...p, work: p.work2 })));
export { pieces, more, left };

// ---- files
const NOTES = [];
{
  let list = [],
    size = 0;
  for (const p of pieces) {
    const text = JSON.stringify({ user: user.get(p.id) ?? 0, lines: p.score.lines.map((l) => [l.name, l.sound]), notes: packed(p.score) });
    const now = gzipSync(text).length * 0.8; // together they pack better
    if (list.length && size + now > FILE) {
      NOTES.push(list);
      list = [];
      size = 0;
    }
    list.push(text);
    size += now;
  }
  if (list.length) NOTES.push(list);
}
const list = (f) => [...new Set(pieces.map(f))];
const composers = list((p) => p.by).sort(),
  meters = list((p) => p.meter),
  whom = list((p) => p.whom),
  kinds = list((p) => p.figure.kind);
const index = {
  about: 'Made by library/build.mjs from PDMX (zenodo.org/records/15571083), CC BY 4.0. See library/README.md.',
  composers: composers.map((name) => {
    const p = pieces.find((x) => x.by === name);
    return [name, p.born, p.died];
  }),
  meters,
  whom,
  kinds,
  files: NOTES.map((l) => l.length),
  id: pieces.map((p) => +p.id),
  title: pieces.map((p) => p.title),
  by: pieces.map((p) => composers.indexOf(p.by)),
  work: pieces.map((p) => p.work2),
  meter: pieces.map((p) => meters.indexOf(p.meter)),
  bars: pieces.map((p) => p.score.bars),
  bpm: pieces.map((p) => p.score.bpm),
  for: pieces.map((p) => whom.indexOf(p.whom)),
  key: pieces.map((p) => p.score.key + (p.score.minor ? 12 : 0)),
  rounds: pieces.map((p) => p.score.rounds),
  liked: pieces.map((p) => Math.round(p.liked * 10)),
  kind: pieces.map((p) => kinds.indexOf(p.figure.kind)),
  petals: pieces.map((p) => p.figure.p),
  hue: pieces.map((p) => Math.round(p.figure.hues[1] - p.figure.hues[0])),
  more,
};
const text = JSON.stringify(index),
  kb = (n) => `${(n / 1024).toFixed(0)} KB`;
if (process.argv[1]?.endsWith('build.mjs')) {
  const sizes = NOTES.map((l) => [l.length, `[${l.join(',\n')}]`]).map(([n, t]) => [n, t.length, gzipSync(t).length]);
  console.log(`${pieces.length} pieces, ${groups.size} works, ${composers.length} composers; left out:`, left);
  console.log(`index ${kb(text.length)}, packed ${kb(gzipSync(text, { level: 9 }).length)}`);
  for (const [k, v] of Object.entries(index)) console.log(`  ${k}: packed ${kb(gzipSync(JSON.stringify(v), { level: 9 }).length)}`);
  console.log(`${sizes.length} files of notes, largest ${kb(Math.max(...sizes.map((s) => s[2])))} packed, together ${kb(sizes.reduce((a, s) => a + s[1], 0))}, packed ${kb(sizes.reduce((a, s) => a + s[2], 0))}`);
  if (!flags.includes('--dry')) {
    if (existsSync(OUT)) rmSync(OUT, { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(new URL('index.json', OUT), text);
    NOTES.forEach((l, i) => writeFileSync(new URL(`${i}.json`, OUT), `[${l.join(',\n')}]\n`));
  }
}
