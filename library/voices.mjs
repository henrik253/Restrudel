// voices.mjs: read.py gives notes and lines (a hand, an instrument). The drawing and the player want to know more: what
// is the melody, what is the bass, which key is it? What a score is: app/frontend/src/sketch/README.md.
import { leading } from '../app/frontend/src/sketch/lead.ts';

const sum = (list) => list.reduce((a, b) => a + b, 0),
  mean = (list, other = 0) => (list.length ? sum(list) / list.length : other);
const NEAR = 10; // hundredths of a beat: the tones of a chord
const BASS = 56; // a bass lies below g sharp

/** Notes that begin together, in the order of time. A note is [start, length, pitch, loudness, line] and its number. */
function moments(notes) {
  const out = [];
  for (const n of notes) {
    if (out.length && n[0] - out.at(-1)[0][0] < 1) out.at(-1).push(n);
    else out.push([n]);
  }
  return out;
}

/** The upper edge of a line: every note that no higher one of the same line sounds over. */
const edge = (notes) =>
  notes.filter((n) => !notes.some((m) => m !== n && m[2] > n[2] && m[0] <= n[0] && m[0] + m[1] > n[0] + NEAR));

/** How much a line looks like the one that people sing. */
function sings(line, notes, all, loop) {
  const top = moments(edge(notes)).map((g) => g.reduce((a, b) => (b[2] > a[2] ? b : a)));
  if (top.length < 3) return -9;
  let until = 0,
    sounds = 0;
  for (const [at, long] of top) {
    sounds += Math.max(0, at + long - Math.max(at, until));
    until = Math.max(until, at + long);
  }
  const steps = top.slice(1).map((n, i) => Math.abs(n[2] - top[i][2])),
    still = steps.filter((x) => !x).length / steps.length,
    small = steps.filter((x) => x > 0 && x < 5).length / steps.length,
    many = new Set(top.map((n) => n[2])).size,
    high = mean(top.map((n) => n[2])) - mean(all.map((n) => n[2]));
  // somebody sings or plays, and a piano goes with it
  const solo = /voice|soprano|alto|tenor/.test(line.name) ? 2 : +!/hand|middle|pedal|piano|harpsichord|organ|bass|timpani/.test(line.name);
  return (
    1.6 * Math.min(1, sounds / loop) +
    high / 10 +
    1.1 * small -
    1.6 * still +
    0.6 * Math.min(1, many / 7) +
    0.5 * solo +
    0.02 * mean(top.map((n) => n[3]))
  );
}

/** For every note: 0 melody, 1 chords, 2 bass, 3 drums. */
export function voicesOf({ notes, lines, bars, beat }) {
  const out = notes.map((n) => (n[2] < 0 ? 3 : 1)),
    tuned = notes.map((n, i) => [...n, i]).filter((n) => n[2] >= 0);
  if (!tuned.length) return out;
  const loop = bars * beat * 100,
    own = lines.map((_, k) => tuned.filter((n) => n[4] === k)),
    worth = lines.map((l, k) => (own[k].length ? sings(l, own[k], tuned, loop) : -99)),
    first = worth.indexOf(Math.max(...worth));
  // where that line is silent for a beat and more, another one may go on
  const mine = own[first],
    silent = ([at]) => !mine.some((m) => m[0] - 100 < at && m[0] + m[1] + 100 > at),
    others = lines.length > 1 ? edge(tuned.filter((n) => n[4] !== first && silent(n))) : [];
  const groups = moments([...edge(mine), ...others].sort((a, b) => a[0] - b[0])).map((g) =>
    g.map((n) => ({ p: n[2], y: n[3] * (n[4] === first ? 1 : 0.7), q: n[0], n })),
  );
  if (groups.length) for (const t of leading(groups, 200)) out[t.n[5]] = 0;
  for (const g of moments(tuned)) {
    const low = g.reduce((a, b) => (b[2] < a[2] ? b : a));
    if (low[2] < BASS && out[low[5]] === 1) out[low[5]] = 2;
  }
  return out;
}

// Krumhansl: how well every tone fits a key
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function like(a, b) {
  const x = mean(a),
    y = mean(b);
  return (
    sum(a.map((v, i) => (v - x) * (b[i] - y))) /
    Math.sqrt(sum(a.map((v) => (v - x) ** 2)) * sum(b.map((v) => (v - y) ** 2)) || 1)
  );
}

const TONES = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 };
/** "Nocturne in C-sharp minor" says it. */
export function keyInTitle(title) {
  const m = title.toLowerCase().match(/\b(?:in|en|em) ([a-h])(?:[\s-]*(flat|sharp|#|b\b|♭|♯))?[\s-]*(major|minor|maj|min|dur|moll)?\b/);
  if (!m || !(m[2] || m[3])) return null;
  const tone = (TONES[m[1]] + (/^(flat|b|♭)$/.test(m[2] ?? '') ? 11 : m[2] ? 1 : 0)) % 12;
  return { key: tone, minor: m[3] ? /^m(in|oll)/.test(m[3]) : null };
}

/** The key: the printed signature, the tones that sound, the first and the last bass, and what the title says. */
export function keyOf({ notes, fifths, mode, bars, beat }, title) {
  const tuned = notes.filter((n) => n[2] >= 0),
    chroma = Array(12).fill(0),
    said = keyInTitle(title);
  for (const [, long, p] of tuned) chroma[p % 12] += Math.min(long, 200);
  const groups = moments(tuned),
    low = (g) => g.reduce((a, b) => (b[2] < a[2] ? b : a))[2] % 12,
    first = low(groups[0]),
    last = low(groups.at(-1).at(-1)[0] > (bars - 1) * beat * 100 - 1 ? groups.at(-1) : groups[0]);
  let best = null;
  for (let key = 0; key < 12; key++)
    for (const minor of [false, true]) {
      const signs = ((((key + (minor ? 3 : 0)) * 7) % 12) + 12) % 12, // sharps of this key, 0 to 11
        off = Math.min((((signs - fifths) % 12) + 12) % 12, (((fifths - signs) % 12) + 12) % 12);
      const worth =
        like(
          chroma.map((_, i) => chroma[(i + key) % 12]),
          minor ? MINOR : MAJOR,
        ) +
        (off === 0 ? 0.5 : off === 1 ? 0.12 : 0) +
        (off === 0 && mode ? (mode === (minor ? 'minor' : 'major') ? 0.2 : 0) : 0) +
        (first === key ? 0.1 : 0) +
        (last === key ? 0.08 : 0) +
        (said && said.key === key && (said.minor === null || said.minor === minor) ? 0.35 : 0);
      if (!best || worth > best.worth) best = { key, minor, worth };
    }
  return { key: best.key, minor: best.minor };
}
