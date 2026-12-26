// pack.mjs: a piece as the page plays it, and how its notes are written into the small files. What reads them again is
// app/frontend/src/sketch/library.ts.
import { keyOf, voicesOf } from './voices.mjs';

const SOUNDING = 40; // seconds a piece should at least play: so often it is repeated

/** A score as the page plays it, without its code. o: a line of scores.jsonl (read.py). */
export function scoreOf(o, title, by) {
  const voice = voicesOf(o),
    seconds = (o.bars * o.beat * 60) / o.bpm;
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

/** The notes of every line as five lists: how far after the one before, how long, how much higher, how loud, which voice. */
export function packed({ lines, line, notes }) {
  return lines.map((_, k) => {
    const mine = notes.filter((_, i) => line[i] === k);
    return [
      runs(mine.map((n, i) => n[0] - (mine[i - 1]?.[0] ?? 0))),
      runs(mine.map((n) => n[1])),
      mine.map((n, i) => n[2] - (mine[i - 1]?.[2] ?? 60)),
      runs(mine.map((n) => n[3])),
      runs(mine.map((n) => n[5])),
    ];
  });
}

// ---------------------------------------------------------------- the figure

const SIGNS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * The twelve numbers of a figure, one sign each: 64 steps between the smallest and the largest that this kind of figure
 * has. figures: [{ kind, numbers: [q, e, d] }] -> { ranges: { flower: [[low, high], ...] }, signs: ['QxB...', ...] }
 */
export function figures(list) {
  const ranges = {};
  for (const f of list)
    f.numbers.flat().forEach((x, i) => {
      const r = ((ranges[f.kind] ??= [])[i] ??= [x, x]);
      r[0] = Math.min(r[0], x);
      r[1] = Math.max(r[1], x);
    });
  const signs = list.map((f) =>
    f.numbers
      .flat()
      .map((x, i) => {
        const [a, b] = ranges[f.kind][i];
        return a === b ? '' : SIGNS[Math.round(((x - a) / (b - a)) * 63)];
      })
      .join(''),
  );
  return { ranges, signs };
}
