#!/usr/bin/env node
// build.mjs: makes the files that the page loads: app/frontend/public/library/index.json, tips.json and the notes.
//
//     node library/build.mjs WORK [--dry]
//
// reads WORK/rows.jsonl (choose.py), WORK/scores.jsonl (read.py), WORK/sources.jsonl (fetch.py) and the tables in this
// folder. The same input gives the same files. --dry writes nothing and only counts.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { look } from '../app/frontend/src/sketch/look.js';
import { figures, packed, scoreOf } from './pack.mjs';
import { plain, titleOf } from './titles.mjs';
import { feel, forWhom, liked, sameWorks, similar } from './works.mjs';

const HERE = new URL('.', import.meta.url),
  OUT = new URL('../app/frontend/public/library/', HERE);
const FILE = 36_000; // bytes, packed, that a file of notes may have
const FAME = 0.75; // what a point in nicknames.tsv adds to how well a piece is liked
const DAY = 8; // recommendations for one day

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

/** The figure of a score and what it measures. That takes a while, so it is kept in WORK/figures.jsonl, until the rules
 * by which a figure is drawn change. */
const FIGURES = `${work}/figures.jsonl`,
  known = new Map(existsSync(FIGURES) ? lines('figures.jsonl') : []),
  sha1 = (text) => createHash('sha1').update(text).digest('base64'),
  sketch = (name) => readFileSync(new URL(`../app/frontend/src/sketch/${name}.js`, HERE), 'utf8'),
  RULES = sha1(sketch('look') + sketch('traits') + sketch('shapes'));
function figureOf(score) {
  const { bars, beat, bpm, key, minor, notes } = score,
    hash = sha1(JSON.stringify([RULES, bars, beat, bpm, key, minor, notes]));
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
  lives = new Map(table('composers.tsv').map((r) => [r.name, { born: +r.born, died: +r.died }])),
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
    const title = mine?.title || titleOf(row, o.credits),
      by = mine?.by || row.composer; // the label is not always right: the famous minuet is by Petzold and not by Bach
    const score = scoreOf(o, title, by),
      figure = figureOf(score);
    pieces.push({
      id: row.id,
      title,
      by,
      ...(mine?.by ? lives.get(by) : { born: row.born, died: row.died }),
      work: mine?.title ? '' : row.work, // PDMX's name for the work is well spelt, but not always right
      tip: mine?.tip === 'yes',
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
const SMALL = new Set('a an and the in of for by to on from with de la le les el los der die das und im in for no nr op'.split(' '));
const root = sameWorks(pieces);
pieces.forEach((p, i) => (p.work2 = root[i]));
const groups = Map.groupBy(pieces, (p) => p.work2);
for (const g of groups.values()) {
  // one line of a piece for several is not the best version of it
  const full = g.some((p) => p.traits.poly > 1.6);
  for (const p of g) if (full && p.traits.poly < 1.25) p.liked -= 0.7;
  // and the one that a reader recommends comes before all others
  const best = Math.max(...g.map((p) => p.liked));
  for (const p of g) if (p.tip) p.liked = best + 0.01;
}
// nicknames.tsv: other names, also in other languages, and how famous a work is; views do not know that Für Elise is
const names = table('nicknames.tsv').map((r) => ({ ...r, words: new RegExp(r.words) }));
for (const p of pieces) p.named = [plain(p.title), plain(p.work)];
for (const g of groups.values()) {
  const mine = names.filter((n) => g[0].by.endsWith(n.composer) && g.some((p) => p.named.some((t) => n.words.test(t)))),
    fame = Math.max(0, ...mine.map((n) => +n.fame));
  // the most famous ones never stand far behind, however few have seen the scores that are in this collection
  for (const p of g) p.liked = Math.max(p.liked + FAME * fame, fame === 2 ? 6 + p.liked / 10 : 0);
  // the words by which somebody may look for it and that stand in no title: nicknames, and the name of the whole work
  const known = new Set(g.flatMap((p) => plain(`${p.title} ${p.by}`).split(' '))),
    also = [...mine.map((n) => n.also), ...g.map((p) => p.work)].flatMap((t) => plain(t).split(' '));
  g[0].also = [...new Set(also)].filter((w) => !known.has(w) && !SMALL.has(w)).join(' ');
  for (const p of g) p.also = g[0].also;
}
pieces.sort((a, b) => b.liked - a.liked || a.id - b.id);
const place = new Map();
for (const p of pieces) if (!place.has(p.work2)) place.set(p.work2, place.size);
for (const p of pieces) {
  p.work2 = place.get(p.work2);
  p.feel = feel(p);
}
const more = similar(pieces.map((p) => ({ ...p, work: p.work2 })));

// ---- eight recommendations for a day: dealt like cards, the best liked first, nobody twice in a hand
const tips = [];
{
  const deck = [],
    seen = new Set();
  pieces.forEach((p, i) => {
    if (p.tip && !seen.has(p.work2)) deck.push(i);
    if (p.tip) seen.add(p.work2);
  });
  const days = Math.floor(deck.length / DAY);
  for (let d = 0; d < days; d++) tips.push([]);
  for (const i of deck) {
    const free = tips.filter((t) => t.length < DAY && !t.some((j) => pieces[j].by === pieces[i].by));
    // the shortest hand; among those the one that has the fewest pieces of this kind
    free.sort((a, b) => a.length - b.length || same(a, i) - same(b, i));
    free[0]?.push(i);
  }
  function same(hand, i) {
    const p = pieces[i];
    return hand.reduce((n, j) => n + (pieces[j].whom === p.whom) + (pieces[j].score.minor === p.score.minor) + (Math.abs(Math.log2(pieces[j].score.bpm / p.score.bpm)) < 0.4), 0);
  }
}
export { pieces, more, left, tips };

// ---- files
const NOTES = [];
{
  let list = [],
    size = 0;
  for (const [i, p] of pieces.entries()) {
    const { fifths, lines } = p.score,
      text = JSON.stringify({ id: +p.id, user: user.get(p.id) ?? 0, fifths, lines: lines.map((l) => [l.name, l.sound]), more: more[i], notes: packed(p.score) });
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
const { ranges, signs } = figures(pieces.map((p) => p.figure)),
  home = Array(12).fill(0);
pieces.forEach((p, i) => {
  home[p.score.key] = p.figure.hues[0];
  p.signs = signs[i];
});
// how else people write a name; what differs in one letter is found anyway (library.ts)
const SPELLED = {
  'Pyotr Ilyich Tchaikovsky': 'Peter Tschaikowsky Chaikovski Czajkowski',
  'Modest Mussorgsky': 'Moussorgski Musorgski',
  'Nikolai Rimsky-Korsakov': 'Rimski Korsakow Korsakoff',
  'Frédéric Chopin': 'Szopen Schopin',
  'Johann Pachelbel': 'Pachabel Pachebel Packelbel',
  'Antonín Dvořák': 'Dvorschak Dworzak',
  'Franz Liszt': 'List Ferenc',
  'Mykola Leontovych': 'Leontowitsch',
  'Alexander Scriabin': 'Skrjabin',
  'Mikhail Glinka': 'Michail',
  'Claude Joseph Rouget de Lisle': 'National anthem',
  'Johann Strauss II': 'Jr junior Sohn',
  'Christian Petzold': 'Johann Sebastian Bach', // everybody looks for his minuets under this name
};
/** What the page knows of these pieces before it has their notes. Read by app/frontend/src/sketch/library.ts. */
function columns(some) {
  const list = (f) => [...new Set(some.map(f))],
    composers = list((p) => p.by).sort(),
    meters = list((p) => p.meter),
    whom = list((p) => p.whom),
    kinds = list((p) => p.figure.kind);
  return {
    composers: composers.map((name) => {
      const p = some.find((x) => x.by === name);
      return [name, p.born, p.died, ...(SPELLED[name] ? [SPELLED[name]] : [])];
    }),
    meters,
    whom,
    kinds,
    home,
    ranges,
    id: some.map((p) => +p.id),
    title: some.map((p) => p.title),
    by: some.map((p) => composers.indexOf(p.by)),
    work: some.map((p) => p.work2),
    meter: some.map((p) => meters.indexOf(p.meter)),
    bars: some.map((p) => p.score.bars),
    bpm: some.map((p) => p.score.bpm),
    for: some.map((p) => whom.indexOf(p.whom)),
    key: some.map((p) => p.score.key + (p.score.minor ? 12 : 0)),
    rounds: some.map((p) => p.score.rounds),
    kind: some.map((p) => kinds.indexOf(p.figure.kind)),
    figure: some.map((p) => p.signs),
    petals: some.map((p) => p.figure.p),
    hue: some.map((p) => Math.round(p.figure.hues[1] - p.figure.hues[0])),
  };
}
const ABOUT = 'Made by library/build.mjs from PDMX (zenodo.org/records/15571083), CC BY 4.0. See library/README.md.';
const index = {
  about: ABOUT,
  ...columns(pieces),
  files: NOTES.map((l) => l.length),
  also: [...new Map(pieces.map((p) => [p.work2, p.also])).values()], // in the order of the numbers of the works
  liked: pieces.map((p) => Math.round(p.liked * 10)),
};
// the recommendations have a small file of their own, so that the page need not wait for the index
const stands = NOTES.flatMap((l, file) => l.map((_, i) => [file, i])),
  hands = { about: ABOUT, size: pieces.length, ...columns(tips.flat().map((i) => pieces[i])), at: tips.flat().map((i) => stands[i]) };
const text = JSON.stringify(index),
  kb = (n) => `${(n / 1024).toFixed(0)} KB`;
if (process.argv[1]?.endsWith('build.mjs')) {
  const sizes = NOTES.map((l) => [l.length, `[${l.join(',\n')}]`]).map(([n, t]) => [n, t.length, gzipSync(t).length]);
  console.log(`${pieces.length} pieces, ${groups.size} works, ${index.composers.length} composers; left out:`, left);
  console.log(`index ${kb(text.length)}, packed ${kb(gzipSync(text, { level: 9 }).length)}`);
  for (const [k, v] of Object.entries(index)) console.log(`  ${k}: packed ${kb(gzipSync(JSON.stringify(v), { level: 9 }).length)}`);
  console.log(`tips for ${tips.length} days, packed ${kb(gzipSync(JSON.stringify(hands)).length)}`);
  console.log(`${sizes.length} files of notes, largest ${kb(Math.max(...sizes.map((s) => s[2])))} packed, together ${kb(sizes.reduce((a, s) => a + s[1], 0))}, packed ${kb(sizes.reduce((a, s) => a + s[2], 0))}`);
  if (!flags.includes('--dry')) {
    if (existsSync(OUT)) rmSync(OUT, { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(new URL('index.json', OUT), text);
    writeFileSync(new URL('tips.json', OUT), JSON.stringify(hands));
    NOTES.forEach((l, i) => writeFileSync(new URL(`${i}.json`, OUT), `[${l.join(',\n')}]\n`));
  }
}
