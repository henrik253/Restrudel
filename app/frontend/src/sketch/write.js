// write.js: writes a score (README.md says what that is) as Strudel code (strudel.cc) that plays exactly its notes
// and that is pleasant to read. No libraries, and nothing to wait for.
// writeCode(score) gives back a copy of the score with
//   code      the text
//   spots     [from, to, from, to, ...]: the pieces of the text that stand for notes, in the order of the text
//   notes     every note, followed by the numbers of its spots
//   lengths   for every note: how long the code holds it, in hundredths of a beat. Mostly as in the score, see
//             SLACK; for a drum it means nothing
//   mirror    for every note: when it begins if the code is played backwards, in hundredths of a beat from the
//             beginning of the loop
//   turns     the places in the text where "Backwards" has to put .rev()
// parts(song) cuts the code into pieces for the page and makes the small changes "Faster", "Backwards" and "Synth".
// A score may bring lines of its own, a hand or an instrument each: lines: [{ name, sound }], and line: for every note
// the number of its line. They then take the place of melody, chords and bass in the text.
//
// Every bar is written in many ways, and the one that costs the reader least wins: every name, rest, pair of
// brackets, @ and * is a sign to think about.

const WIDE = 44; // no line is longer than this, if possible
// a length may be wrong by a quarter of a beat, if that saves signs. A beginning is never wrong
const SLACK = 25;
const KIT = [
    [-1, 'bd'],
    [-2, 'sd'],
    [-5, 'cp'],
    [-6, 'rim'],
    [-7, 'lt'],
    [-3, 'hh'],
    [-4, 'oh'],
    [-8, 'cr'],
  ],
  RIM = -6;

const gcd = (a, b) => (b ? gcd(b, a % b) : a),
  lcm = (a, b) => (a / gcd(a, b)) * b;
const sum = (list) => list.reduce((a, b) => a + b, 0),
  last = (list) => list[list.length - 1];
// the cheapest one, of equals the first
const least = (list) => list.reduce((a, b) => (b && !(a?.cost <= b.cost + 1e-9) ? b : a), null);
const near = (a, b, by = 0.5) => Math.abs(a - b) <= by + 1e-6;
const digits = (x, n = 2) => String(+x.toFixed(n)).replace(/^0\./, '.');

// ---------------------------------------------------------------- names
// The key decides whether a black key is called f# or gb. It is the key whose usual mixture of tones (Krumhansl and
// Kessler) fits best. If the score says how many sharps (1, 2 ...) or flats (-1, -2 ...) are printed (fifths), only
// the two keys with that many are possible.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const SHARP = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'],
  FLAT = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];

function speller(notes, fifths) {
  const heard = Array(12).fill(0),
    printed = Number.isInteger(fifths);
  for (const [, long, p] of notes) if (p >= 0) heard[p % 12] += long;
  // 7 * tone % 12 counts the fifths from c upwards: f# is 6, c# 7, g# 8 ... What lies further up than "reach" is
  // written as a flat.
  let best = -Infinity,
    reach = 8;
  for (const [mix, first, up, above] of [
    [MAJOR, 5, 8, 0],
    [MINOR, 3, 6, 3],
  ])
    for (let k = 0; k < 12; k++) {
      // the main tone, counted in fifths from c
      const tonic = printed ? fifths + above : ((7 * k + first) % 12) - first;
      if (printed && (7 * k - tonic) % 12) continue;
      const mean = sum(mix) / 12,
        fit = sum(heard.map((x, i) => x * (mix[(i - k + 12) % 12] - mean))) / Math.hypot(...mix.map((x) => x - mean));
      // the second and the sixth tone are low, as in Spanish and Balkan music: flats
      const dark = heard[(k + 1) % 12] + heard[(k + 8) % 12] > 0.1 * sum(heard);
      if (fit > best) {
        best = fit;
        reach = tonic + (dark ? 6 : up);
      }
    }
  return (p) => ((7 * p) % 12 > reach ? FLAT : SHARP)[p % 12] + (Math.floor(p / 12) - 1);
}

// ---------------------------------------------------------------- one bar
// A score counts in rounded hundredths of a beat: 33 is a third. split(33) = 3: the coarsest division of the beat
// that has this moment.
const SPLITS = [1, 2, 4, 3, 8, 6, 16, 12, 32, 5, 10, 7, 14, 24, 9, 20, 25, 50, 100],
  split = (t) => SPLITS.find((d) => near((Math.round((t * d) / 100) * 100) / d, t));
// For a beat of a score with lines whose moments, each looked at alone, do not go together: 44 is 7/16, but beside 11
// and 78 it is 4/9. Such a score is printed music, so ninths are meant; in other scores they are chance.
const TOGETHER = [9, 11, 13, 14, 15, 17, 18, 19, 21, 22, 24, 25, 27, 30, 36, 45, 60];
const EVEN = [1, 2, 3, 4, 6, 8, 12, 16],
  simple = (t) => [1, 2, 4, 3, 8, 6].includes(split(t));

// The simplest text for one bar, or for several when a note sounds over the bar line.
// strokes: [{ from, long, text, cost, slack }], one after another, from and long in hundredths of a beat. slack: how
// wrong the length may be; a drum has no length, its slack is endless.
// Gives back a tree: every node has text and cost, and one of: stroke and long (a note or chord), kids (a row in
// brackets), same (one thing several times), or nothing (a rest).
function simplest(strokes, wide, bars, clip, bare) {
  const drum = strokes[0]?.slack === Infinity,
    REST = { text: '~', cost: drum ? 0.6 : 0.8 };
  if (!strokes.length) return REST;
  // Counts in ticks: the coarsest unit in which every beginning is a whole number, and every end too, or nearly. A
  // beat with too many different fractions is counted in hundredths.
  const snap = (t, d) => (Math.round((t * d) / 100) * 100) / d,
    starts = strokes.map((s) => split(s.from)),
    end = (s) => s.from + s.long / clip;
  for (const b of new Set(strokes.map((s) => Math.floor(s.from / 100)))) {
    const mine = strokes.flatMap((s, i) => (Math.floor(s.from / 100) === b ? [i] : [])),
      apart = (d) => new Set(mine.map((i) => snap(strokes[i].from, d ?? starts[i]))).size === mine.length,
      all = apart() ? mine.map((i) => starts[i]).reduce(lcm) : Infinity;
    if (all <= 40) continue;
    const one =
      strokes[0].printed &&
      TOGETHER.find((d) => apart(d) && mine.every((i) => near(snap(strokes[i].from, d), strokes[i].from)));
    if (one || all > 100) for (const i of mine) starts[i] = one || 100;
  }
  const ends = strokes.map((s, i) => {
    if (drum) return 1;
    const to = end(s),
      slack = simple(to) ? 0.5 : Math.max(0.5, s.slack / clip),
      first = snap(s.from, starts[i]) + 1;
    return SPLITS.find((d) => snap(to, d) > first && near(snap(to, d), to, slack)) ?? 100;
  });
  const beat = [100 / gcd(100, wide / bars), ...starts, ...ends].reduce(lcm),
    full = Math.round((wide * beat) / 100),
    ticks = (t, d) => (Math.round((t * d) / 100) * beat) / d;
  const all = strokes.map((s, i) => ({
      ...s,
      i,
      a: ticks(s.from, starts[i]),
      b: ticks(end(s), ends[i]),
      to: (end(s) * beat) / 100,
    })),
    inside = (a, b) => all.filter((s) => s.a >= a && s.a < b),
    known = new Map();

  // a stroke that lasts w ticks. less, more: the shortest and the longest note of a chord. real: the length with swing
  function one(s, w) {
    const long = ((w * 100) / beat) * clip,
      off = drum ? 0 : Math.abs(long - s.long),
      wrong = long - (s.real ?? s.long);
    return Math.max(wrong + s.less, s.more - wrong) > s.slack + 1
      ? null
      : { text: s.text, stroke: s.i, long, cost: s.cost + (off > 1.01 ? 0.3 + off / 25 : 0) };
  }
  // what it costs that a step is w steps long. A drum has no length, so bd@3 would say something wrong
  const weigh = (w, node) =>
    w === 1
      ? 0
      : (w % 1 ? 1.4 : w <= 4 ? 1 : w <= 8 ? 1.3 : w <= 16 ? 2.3 : 3.5) +
        (drum ? (node === REST ? 1.5 : 3) : 0) +
        (node.same ? 3 : node.kids ? 1 : 0);

  // everything between two ticks as one step
  function step(a, b) {
    const key = a * 2 ** 24 + b;
    if (known.has(key)) return known.get(key);
    const here = inside(a, b),
      n = here.length,
      ways = [];
    let best = REST;
    if (n) {
      if (n === 1 && here[0].a === a) ways.push(one(here[0], b - a));
      if (ways[0]?.cost !== here[0].cost) {
        for (let k = 2; k <= n; k++) if (n % k === 0) ways.push(times(a, b, k, here));
        // finest: into how many steps this has to be cut, so that everything has its place. Any other number of steps
        // must divide it
        const top = !a && b === full,
          bar = top ? bars : 1,
          left = Array(n + 1).fill(0),
          seen = new Set(),
          finest = lcm(
            (b - a) / here.reduce((g, s) => gcd(gcd(g, s.a - a), drum || s.b >= b ? 0 : s.b - a), b - a),
            bar,
          ),
          done = [];
        // what the strokes from the i-th on cost at least: every name must be written once
        for (let i = n - 1; i >= 0; i--) {
          left[i] = left[i + 1] + (seen.has(here[i].text) ? 0 : here[i].cost);
          seen.add(here[i].text);
        }
        for (let k = 2; k <= finest; k = k < 32 * bar ? k + 1 : k < finest ? finest : k + 1) {
          if (finest % k || k % bar || done.some((d) => k % d === 0)) continue;
          ways.push(row(a, b, k, least(ways)?.cost ?? Infinity, here, left));
          const each = (b - a) / k;
          // a finer one can not be simpler
          if (here.every((s) => (s.a - a) % each === 0 && (drum || (s.b - a) % each === 0))) done.push(k);
        }
      }
      best = least(ways);
    }
    known.set(key, best);
    return best;
  }
  // the same k times: hh*8
  function times(a, b, k, here) {
    const each = (b - a) / k,
      m = here.length / k;
    if (each % 1 || here.some((s, i) => i >= m && (s.a !== here[i - m].a + each || s.text !== here[i - m].text)))
      return null;
    const same = Array.from({ length: k }, (_, i) => step(a + i * each, a + (i + 1) * each)),
      [first] = same;
    return !first || first.same || same.some((x) => x?.text !== first.text)
      ? null
      : { text: `${first.text}*${k}`, same, deep: first.deep, cost: first.cost + (k === 2 ? 2.2 : 1.5) };
  }
  // k steps in a row, in brackets. Counts in half steps, so that something can be one and a half steps long: cost[i]
  // is the cheapest way to half step i, back[i] where its last step began, nodes[i] what it is.
  // Gives up when it gets dearer than limit.
  function row(a, b, k, limit, here, left) {
    const each = (b - a) / k,
      half = each / 2,
      n = 2 * k,
      top = !a && b === full,
      unit = top ? k / bars : k,
      frame = (top && bare ? 0 : 1.6) + ((beat % each ? each % beat === 0 : EVEN.includes(beat / each)) ? 0 : 0.8);
    if (left[0] + frame >= limit) return null;
    // many: in a long row one has to count
    const many = unit > 8 ? (drum ? 0.35 : 0.1) : 0,
      cost = new Float64Array(n + 1).fill(Infinity),
      back = new Int32Array(n + 1),
      nodes = Array(n + 1);
    cost[0] = 0;
    // a very fine row: only where something begins or ends
    const stops =
      unit <= 64
        ? null
        : [
            ...new Set([
              0,
              n,
              ...here.flatMap((s) =>
                [s.a, Math.max(s.a + each, Math.min(b, s.b))].map((t) => 2 * Math.round((t - a) / each)),
              ),
            ]),
          ].sort((x, y) => x - y);
    for (let p = 0, q = 0; p < (stops ? stops.length - 1 : n); p++) {
      const i = stops ? stops[p] : p,
        t = a + i * half;
      while (q < here.length && here[q].a < t) q++;
      if (cost[i] + left[q] + frame >= limit) continue;
      const now = here[q]?.a === t ? here[q] : null,
        next = here[now ? q + 1 : q]?.a ?? Infinity,
        free = Math.min(n, Math.floor((next - a) / half + 1e-9)),
        quiet = nodes[i] === REST,
        long = i - back[i] > 2;
      const go = (j, node) => {
        const w = (j - i) / 2,
          sure = cost[i] + node.cost + weigh(w, node) + many + (quiet && node === REST && (w > 1 || long) ? 1 : 0);
        if (sure < cost[j] - 1e-9) {
          cost[j] = sure;
          back[j] = i;
          nodes[j] = node;
        }
      };
      const reach = (j) => {
        const node = now ? one(now, (j - i) * half) : REST;
        if (node) go(j, node);
      };
      if (stops) {
        for (let r = p + 1; stops[r] <= free; r++) reach(stops[r]);
        continue;
      }
      for (let j = i + 2; j <= free; j++) if (!((j - i) % 2) || (!drum && j <= i + 8)) reach(j);
      if (i % 2 === 0)
        for (let w = 1; w <= unit && w < k && i + 2 * w <= n; w++) {
          // a group stays inside its bar
          if (
            ((i / 2) % unit) + w > unit ||
            (!(unit % w === 0 && (i / 2) % w === 0) &&
              !(w === 2 && (unit === 3 || (unit === 7 && ((i / 2) % unit) % 2 === 0))))
          )
            continue;
          const to = t + w * each;
          if (next >= to && (!now || one(now, to - t)?.cost === now.cost)) continue;
          if (drum || here.every((s) => s.a < t || s.a >= to || s.to <= to + (SLACK * beat) / 100 / clip)) {
            const node = step(t, to);
            if (node) go(i + 2 * w, node);
          }
        }
    }
    if (!(cost[n] + frame < limit)) return null;
    const kids = [];
    for (let j = n; j; j = back[j]) {
      const w = (j - back[j]) / 2,
        node = nodes[j];
      kids.unshift({ ...node, text: w > 1 ? `${node.text}@${w}` : node.text, at: ((a + back[j] * half) * 100) / beat });
    }
    const deep = Math.max(0, ...kids.map((x) => x.deep ?? 0));
    return {
      text: `[${kids.map((x) => x.text).join(' ')}]`,
      kids,
      deep: deep + 1,
      cost: cost[n] + frame + (top && bare ? 0 : 0.5 * deep),
    };
  }
  return step(0, full);
}

// The strokes of a tree in the order of its text: for each place a list of [number of the stroke, length]
const zip = (a, b) => a.map((list, i) => [...list, ...b[i]]);
const played = (x) =>
  x.stroke !== undefined
    ? [[[x.stroke, x.long]]]
    : x.same
      ? x.same.map(played).reduce(zip)
      : (x.kids ?? []).flatMap(played);

// ---------------------------------------------------------------- one voice
// All bars of a voice. What repeats is written once. each: for every bar of a run, for each name in its text, a list
// of [number of the note, length].
function pattern(strokes, bar, count, clip = 1, bare = false) {
  const cells = [],
    known = new Map(),
    end = count * bar;
  // sounds over the bar line
  const holds = (s, line) =>
    s.slack < Infinity && s.from < line && s.from + s.long + (s.more ?? 0) > line + Math.min(s.slack, s.long / 4);
  // and is written so
  const tied = ({ kids, same, stroke }, n, i) =>
    kids
      ? kids.some(
          (x, k) => x.stroke !== undefined && x.at < i * bar - 0.3 && (kids[k + 1]?.at ?? n * bar) > i * bar + 0.3,
        )
      : same
        ? (i * same.length) % n > 0
        : stroke !== undefined;
  for (let k = 0, n; k < count; k += n) {
    let here,
      node,
      line = 1;
    while (k + line < count && strokes.some((s) => holds(s, (k + line) * bar))) line++;
    // bars with a tie are written together. A bar line without one in the text separates them again
    while (line) {
      n = line;
      here = strokes.filter((s) => s.from >= k * bar && s.from < (k + n) * bar);
      const mine = here.map((s) => ({
          from: s.from - k * bar,
          long: Math.min(s.long, end - s.from),
          real: s.real,
          less: s.less ?? 0,
          more: s.more ?? 0,
          text: s.text,
          cost: s.cost,
          slack: s.slack,
          printed: s.printed,
        })),
        key = JSON.stringify([n, mine]);
      if (!known.has(key)) known.set(key, simplest(mine, n * bar, n, clip, bare));
      node = known.get(key);
      if (!node && clip < 1) return null;
      // no way: be less strict with the lengths
      for (let more = 2; !node; more *= 2)
        node = simplest(
          mine.map((s) => ({ ...s, slack: (s.slack + 1) * more })),
          n * bar,
          n,
          clip,
          bare,
        );
      line = 0;
      for (let i = n - 1; i > 0; i--) if (!tied(node, n, i)) line = i;
    }
    cells.push({
      node,
      n,
      at: k,
      text: node.text,
      names: played(node).flatMap((list) =>
        here[list[0][0]].names.map((_, i) => list.flatMap(([s, long]) => here[s].names[i].map((note) => [note, long]))),
      ),
    });
  }
  // the smallest number of bars that repeats
  const again = (c, size) =>
    (c.at % size) + c.n <= size &&
    (c.at < size || cells.some((d) => d.at === c.at - size && d.n === c.n && d.text === c.text));
  let size = 1;
  while (size < count && (count % size || !cells.every((c) => again(c, size)))) size++;
  // a single bar needs no brackets around it
  if (size === 1 && !bare) return pattern(strokes, bar, count, clip, true);
  const out = [];
  for (const c of cells.filter((c) => c.at < size)) {
    const names = cells
        .filter((d) => d.at % size === c.at)
        .map((d) => d.names)
        .reduce(zip),
      b = last(out);
    if (b && b.n === 1 && c.n === 1 && b.text === c.text) {
      b.run++;
      b.each.push(names);
    } else out.push({ ...c, run: 1, each: [names] });
  }
  return { cells: out, size, bar, cost: sum(out.map((c) => c.node.cost + (c.n > 1 || c.run > 1 ? 1 : 0))) };
}

// Notes that begin together and last equally long are one stroke. What still sounds when the next stroke begins needs
// a line of its own.
function lines(notes, name, slack, printed) {
  const strokes = [],
    out = [];
  for (const x of [...notes].sort((a, b) => a.from - b.from || a.long - b.long || a.pitch - b.pitch)) {
    const s = strokes.find((s) => s.from === x.from && x.long - s.long <= slack);
    if (s) s.notes.push(x);
    else strokes.push({ from: x.from, long: x.long, notes: [x] });
  }
  for (const s of strokes) {
    const count = (long) => s.notes.filter((x) => x.long === long).length,
      tones = [...new Set(s.notes.map((x) => x.pitch))].sort((a, b) => a - b);
    s.long = s.notes.reduce((a, x) => (count(x.long) > count(a) ? x.long : a), s.long);
    s.pitch = sum(tones) / tones.length;
    s.slack = SLACK;
    s.printed = printed;
    s.cost = 0.6 + 0.4 * tones.length;
    s.less = s.long - Math.min(...s.notes.map((x) => x.long));
    s.more = Math.max(...s.notes.map((x) => x.long)) - s.long;
    s.names = tones.map((p) => s.notes.filter((x) => x.pitch === p).map((x) => x.i));
    s.text = tones.length > 1 ? `[${tones.map(name)}]` : name(tones[0]);
  }
  for (const s of strokes.sort((a, b) => a.from - b.from || a.pitch - b.pitch)) {
    const free = out
        .map(last)
        .filter((x) => x.from < s.from && x.from + x.long + x.more - s.from <= Math.min(slack, x.long / 2)),
      far = (x) => Math.abs(x.pitch - s.pitch);
    if (free.length) {
      const x = free.reduce((a, b) => (far(b) < far(a) ? b : a));
      out.find((l) => last(l) === x).push(s);
    } else out.push([s]);
  }
  const high = (l) => sum(l.map((s) => s.pitch)) / l.length;
  return out.sort((a, b) => high(b) - high(a));
}

// The best way to write one line: as it is; with .clip(.5) when the notes are short; or chords and their rhythm
// apart, with .struct("x ~ x").
function write(strokes, bar, count) {
  const drum = strokes[0].slack === Infinity,
    short =
      strokes.filter((s, i) => s.long <= 0.8 * ((strokes[i + 1]?.from ?? count * bar) - s.from)).length /
      strokes.length,
    chords = !drum && sum(strokes.map((s) => s.names.length)) >= 2 * strokes.length,
    ways = [];
  for (const clip of drum || short < 0.6 ? [1] : [1, 0.5, 0.25, 0.6, 0.75]) {
    const more = clip < 1 ? 2.5 : 0,
      note = pattern(strokes, bar, count, clip);
    if (note) ways.push({ note, clip, cost: note.cost + more });
    const struct =
      chords &&
      pattern(
        strokes.map((s) => ({ ...s, text: 'x', cost: 1, names: [s.names.flat()] })),
        bar,
        count,
        clip,
      );
    if (!struct || new Set(struct.cells.map((c) => c.text).filter((x) => x !== '~')).size > 2) continue;
    const hold = new Map(struct.cells.flatMap((c) => c.each.flat(2))),
      tones = harmony(strokes, (s) => hold.get(s.names[0][0]) / clip, bar, count);
    if (tones) ways.push({ note: tones, struct, clip, cost: tones.cost + struct.cost + 3 + more });
  }
  return least(ways);
}

// The chords without their rhythm: each lasts until the next. They change between two strokes, at the coarsest moment
// there is. hold(s): how long the rhythm holds a stroke
function harmony(strokes, hold, bar, count) {
  const out = [];
  for (let k = 0; k < count; k++) {
    const runs = [],
      from = k * bar;
    for (const s of strokes)
      if (s.from >= from && s.from < from + bar) {
        const r = last(runs);
        if (r?.text === s.text) {
          r.till = s.from + hold(s);
          r.names = zip(r.names, s.names);
        } else runs.push({ ...s, till: s.from + hold(s), slack: 0, real: undefined, less: 0, more: 0 });
      }
    runs.forEach((r, i) => {
      const hi = r.from - from,
        lo = i ? runs[i - 1].till - from : 0,
        down = (g) => Math.floor(hi / g + 0.01) * g,
        grid = [bar / 2, 100, 50, 100 / 3, 25, 100 / 6, 12.5].find((g) => down(g) > lo - 0.6);
      r.from = from + (i ? (grid ? down(grid) : hi) : 0);
      r.long = from + bar - r.from;
      if (i) runs[i - 1].long = r.from - runs[i - 1].from;
      out.push(r);
    });
  }
  return out.length < strokes.length ? pattern(out, bar, count) : null;
}

// ---------------------------------------------------------------- swing
// The second half of every slice (a beat or half a beat) comes late. .swingBy(x, n) cuts a bar into n slices and
// moves what begins in the second half of one by x / 2 slices.
// Swing in thirds needs none of this: a@2 b says it better.
function findSwing(notes, bar) {
  return least(
    [100, 50]
      .filter((slice) => bar % slice === 0)
      .map((slice) => {
        const at = notes.map((x) => x.from % slice),
          late = notes
            .filter((x, i) => at[i] > slice / 2 + 1 && at[i] < slice * 0.75 && !simple(x.from))
            .map((x) => x.from % slice),
          count = (r) => late.filter((x) => near(x, r, 1)).length;
        const r = late.reduce((a, b) => (count(b) > count(a) ? b : a), 0),
          mine = late.filter((x) => near(x, r, 1));
        if (mine.length < 6 || at.filter((x) => near(x, slice / 2, 1)).length > mine.length / 8) return null;
        const lo = ((Math.max(...mine) - 0.5) * 2) / slice - 1,
          hi = ((Math.min(...mine) + 0.5) * 2) / slice - 1,
          n = [1, 2, 3, 4].find((n) => near(+((lo + hi) / 2).toFixed(n), (lo + hi) / 2, (hi - lo) / 2));
        if (!n) return null;
        const x = +((lo + hi) / 2).toFixed(n);
        return {
          slice,
          late: (slice / 2) * (1 + x),
          cost: -mine.length,
          text: `.swingBy(${digits(x, 4)}, ${bar / slice})`,
        };
      }),
  );
}

// how far into its slice; a rounded moment just before a slice belongs to it
const within = (t, slice) => ((t + 0.6) % slice) - 0.6;
// a beginning without the swing
const even = (t, { slice, late }) => (near(within(t, slice), late) ? t - within(t, slice) + slice / 2 : t);
// any moment without it
const unbend = (t, { slice, late }) => {
  const r = within(t, slice),
    half = slice / 2;
  return t - r + (near(r, late) ? half : r < late ? (r * half) / late : half + ((r - late) * half) / (slice - late));
};
const bend = (t, { slice, late }) => t + (within(t, slice) >= slice / 2 - 0.6 ? late - slice / 2 : 0);

// mine: the strokes as they are without the swing. rest: beats that do not swing, for instance three notes in one
// beat. They stand outside the swing
function straighten(strokes, swing) {
  const { slice, late } = swing,
    off = (s) => within(s.from, slice),
    beat = (s) => Math.round((s.from - off(s)) / slice),
    swings = (s) => near(off(s), late);
  const stiff = new Set(strokes.filter((s) => !swings(s) && off(s) >= slice / 2 - 0.5).map(beat)),
    rest = strokes.filter((s) => stiff.has(beat(s)));
  if (rest.length > strokes.length / 4) return { mine: [], rest: strokes };
  return {
    rest,
    mine: strokes
      .filter((s) => !stiff.has(beat(s)))
      .map((s) => {
        const from = even(s.from, swing);
        return { ...s, from, long: unbend(s.from + s.long, swing) - from, real: s.long, late: swings(s) };
      }),
  };
}

// ---------------------------------------------------------------- text
// One bar as lines that are not too long, broken at a beat
function rows(node, room, bar) {
  if (node.text.length <= room) return [node.text];
  // a chord of very many notes
  if (!node.kids && !node.same)
    return node.text.match(/[^,]+,?/g).reduce(
      (out, x) => {
        if (last(out).length + x.length <= room - 2) out[out.length - 1] += x;
        else out.push(` ${x}`);
        return out;
      },
      [''],
    );
  const tail = /(@[\d.]+)?$/.exec(node.text)[0],
    out = [];
  if (node.same) {
    out.push(...rows(node.same[0], room - 3, bar));
    out[out.length - 1] += `*${node.same.length}${tail}`;
    return out;
  }
  const { kids } = node,
    best = [{ cost: 0 }],
    space = room - 1 - tail.length,
    on = (i, grid) => near(((kids[i].at - kids[0].at) / grid) % 1, 0, 0.001);
  // best at a bar line, then in the middle, then at a beat
  const cut = (i) =>
    Math.floor(kids[i].at / bar + 1e-6) > Math.floor(kids[i - 1].at / bar + 1e-6)
      ? -40
      : on(i, bar / 2)
        ? 0
        : on(i, 100)
          ? 1
          : 6;
  for (let j = 1; j <= kids.length; j++)
    for (let i = j - 1; i >= 0; i--) {
      const wide = sum(kids.slice(i, j).map((x) => x.text.length + 1));
      if (wide > space && i < j - 1) break;
      const cost = best[i].cost + 4 + ((space - wide) / space) ** 2 + (i ? cut(i) : 0);
      if (!(best[j]?.cost <= cost)) best[j] = { cost, i };
    }
  for (let j = kids.length; j; j = best[j].i) {
    const some = kids.slice(best[j].i, j);
    out.unshift(...(some.length === 1 ? rows(some[0], space - 1, bar) : [some.map((x) => x.text).join(' ')]));
  }
  return out.map((x, i) => (i ? ' ' : '[') + x + (i === out.length - 1 ? `]${tail}` : ''));
}

// name("...") in one line, or name(`<...>`) in several. pad: spaces before it. after: how many signs follow in the
// same line, end: how many of them can not go to the next line.
function call(name, { cells, size, bar }, pad, after, end) {
  // a very short bar that stands twice: a4 a4 and not a4!2
  const list = cells.flatMap((c) =>
      c.run === 2 && c.text.length < 3 ? c.each.map((x) => ({ ...c, run: 1, each: [x] })) : [c],
    ),
    names = list.flatMap((c) => c.each.reduce(zip));
  const tail = (c) => (c.n > 1 ? `@${c.n}` : c.run > 1 ? `!${c.run}` : ''),
    strip = size === 1 && list[0].node.kids,
    line =
      size === 1
        ? strip
          ? list[0].text.slice(1, -1)
          : list[0].text
        : `<${list.map((c) => c.text + tail(c)).join(' ')}>`;
  if (pad + name.length + line.length + 4 + (size === 1 ? end : after) <= WIDE)
    return [`${name}("`, { text: line, names }, '")'];
  // short bars stand together, two or four in a line
  const room = WIDE - pad - 2,
    out = [],
    many = [4, 2].find((n) => size % n === 0 && size > n && (line.length / size) * n <= room * 0.8) ?? 1;
  let bars = 0,
    open = false;
  for (const c of list) {
    const own = rows(c.node, room - tail(c).length, bar);
    own[own.length - 1] += tail(c);
    if (
      open &&
      own.length === 1 &&
      (bars % many || (own[0].length < 4 && last(out).length < 8)) &&
      last(out).length + 1 + own[0].length <= room
    )
      out[out.length - 1] += ` ${own[0]}`;
    else out.push(...own);
    open = own.length === 1;
    bars += c.n * c.run;
  }
  if (strip)
    out.forEach((x, i) => {
      out[i] = x.slice(1, i === out.length - 1 ? -1 : undefined);
    });
  const next = `\n${' '.repeat(pad + 2)}`,
    [from, to] = size === 1 ? ['', ''] : ['<', '>'];
  return [`${name}(\`${from}`, { text: next + out.join(next) + `\n${' '.repeat(pad)}`, names }, `${to}\`)`];
}

export function writeCode(score) {
  const bar = Math.round(score.beat * 100),
    count = score.bars,
    name = speller(score.notes, score.fifths),
    own = score.lines,
    // the drums are the last voice
    voices = own ? [...own.map(() => []), []] : [[], [], [], []],
    DRUMS = voices.length - 1;
  // an unknown drum becomes a rim
  score.notes.forEach(([from, long, pitch, loud, melody, voice], i) =>
    voices[pitch < 0 ? DRUMS : own ? score.line[i] : [0, 1, 2].includes(voice) ? voice : melody ? 0 : 1].push({
      i,
      from,
      long,
      pitch: pitch < 0 && !KIT.some(([p]) => p === pitch) ? RIM : pitch,
      loud,
    }),
  );
  const band = voices[DRUMS].length > 0,
    tuned = voices[0].length + voices[1].length > 0,
    price = (blocks) => sum(blocks.map((b) => b.cost + 3));
  const hits = (list) => {
    const at = new Map();
    for (const x of list) {
      if (!at.has(x.from))
        at.set(x.from, {
          from: x.from,
          long: x.long,
          names: [[]],
          text: KIT.find(([p]) => p === x.pitch)[1],
          cost: 1,
          slack: Infinity,
        });
      at.get(x.from).names[0].push(x.i);
    }
    return [...at.values()].sort((a, b) => a.from - b.from);
  };

  // all voices as blocks, with or without swing
  const compose = (swing) => {
    // a line is one block, or two when some of its beats do not swing
    const line = (strokes, notes, v) => {
      const { mine, rest } = swing ? straighten(strokes, swing) : { mine: strokes, rest: [] },
        loud = sum(notes.map((x) => x.loud)) / notes.length;
      return [mine, rest].flatMap((l, i) =>
        l.length ? [{ ...write(l, bar, count), v, loud, stiff: i === 1, late: l.some((s) => s.late) }] : [],
      );
    };
    const blocks = [],
      drum = (list) => line(hits(list), list, DRUMS),
      kit = KIT.map(([p]) => voices[DRUMS].filter((x) => x.pitch === p)).filter((l) => l.length),
      drums = kit.map(drum),
      [hh, oh] = [-3, -4].map((p) => kit.findIndex((l) => l[0].pitch === p));
    for (let v = 0; v < DRUMS; v++)
      if (voices[v].length) {
        const ways = [1, SLACK].map((slack) => lines(voices[v], name, slack, !!own)),
          same = ways[0].length === ways[1].length && ways[0].every((l, i) => l.length === ways[1][i].length);
        // notes that overlap a little may share a line
        const [a, b] = ways.slice(0, same ? 1 : 2).map((way) =>
          way.flatMap((l) =>
            line(
              l,
              l.flatMap((s) => s.notes),
              v,
            ),
          ),
        );
        blocks.push(...(b && price(b) < price(a) ? b : a));
      }
    // a closed and an open hi-hat are one instrument: they share a line when they never sound together
    if (hh >= 0 && oh >= 0) {
      const hats = [...kit[hh], ...kit[oh]],
        one = new Set(hats.map((x) => x.from)).size === hats.length && drum(hats);
      if (one && price(one) < price([...drums[hh], ...drums[oh]])) drums.splice(hh, 2, one);
    }
    return [...blocks, ...drums.flat()];
  };
  const swing = findSwing(voices.flat(), bar),
    swung = swing && compose(swing),
    plain = compose(null),
    late = !!swung && swung.some((b) => b.late) && price(swung) + 3 < price(plain),
    blocks = late ? swung : plain;

  // ---- put together
  const stiff = blocks.filter((b) => b.stiff),
    main = blocks.filter((b) => !b.stiff),
    alone = blocks.length === 1,
    pad = alone ? 0 : 2,
    top = Math.max(...blocks.map((b) => b.loud));
  // TURN: here goes the .rev() of "Backwards". PIANO: "Synth" needs room for 14 signs more
  const TURN = {},
    PIANO = '.sound("piano")',
    sounds = own?.filter((_, v) => voices[v].length).map((x) => `.sound("${x.sound}")`),
    // the one sound of all lines stands once, at the end
    same = !band && (!own || sounds.every((x) => x === sounds[0])),
    all = sounds?.[0] ?? PIANO,
    pieces = [`setcpm(${digits(score.bpm)}${score.beat === 1 ? '' : `/${digits(score.beat)}`})\n`],
    wide = (list) => sum(list.map((x) => (x.text ?? (x === TURN ? '' : x)).length));
  const label = own
    ? [...own.map((x) => x.name), 'drums']
    : [
        'melody',
        voices[1].some((x, i, l) => l[i + 1]?.from === x.from) ? 'chords' : 'middle voice',
        'bass',
        'drums',
      ];
  const sound = (v) =>
    own ? `.sound("${own[v].sound}")` : band && tuned && v === 2 ? '.sound("gm_acoustic_bass")' : PIANO;
  const put = (list) =>
    list.forEach((b, i) => {
      const quiet = b.loud / top,
        end = [b.stiff && TURN, i < list.length - 1 && ','].filter(Boolean);
      const calls = [
        b.clip < 1 && `.clip(${digits(b.clip)})`,
        alone && late && TURN,
        alone && late && swing.text,
        quiet < 0.65 && `.gain(${digits(quiet, 1)})`,
        b.v < DRUMS && (!same || alone) && sound(b.v),
      ].filter(Boolean);
      if (!alone && b.v !== list[i - 1]?.v) pieces.push(`  // ${label[b.v]}${b.stiff ? ', without swing' : ''}\n`);
      let used = pad;
      const add = (list) => {
        for (const x of list) if (x.names) x.block = b;
        pieces.push(...list);
        const text = list.map((x) => x.text ?? (x === TURN ? '' : x)).join(''),
          at = text.lastIndexOf('\n');
        used = at < 0 ? used + text.length : text.length - at - 1;
      };
      const more = (list) => {
        if (used + wide(list) + wide(end) + (/^\.sound/.test(list[0]) && (own || list[0] === PIANO) ? 14 : 0) > WIDE)
          add([`\n${' '.repeat(pad + 2)}`]);
        add(list);
      };
      pieces.push(' '.repeat(pad));
      add(
        call(
          b.v < DRUMS ? 'note' : 's',
          b.note,
          pad,
          b.struct ? 0 : wide([...calls, ...end]),
          b.struct || calls.length ? 0 : wide(end),
        ),
      );
      if (b.struct) {
        const s = call('.struct', b.struct, pad + 2, 0, 0);
        if (s[0].endsWith('"')) more(s);
        else add(call('.struct', b.struct, pad, WIDE, WIDE));
      }
      for (const c of calls) more([c]);
      pieces.push(...end, i < list.length - 1 ? '\n' : '');
    });
  if (!blocks.length) pieces.push('silence');
  else if (alone) put(blocks);
  else {
    pieces.push('stack(\n');
    put(main);
    pieces.push('\n)');
    if (late) pieces.push(TURN, swing.text);
    if (stiff.length) {
      pieces.push('.stack(\n');
      put(stiff);
      pieces.push('\n)');
    }
    if (same) pieces.push(late ? '\n  ' : '', all);
  }
  if (!late) pieces.push(TURN);

  // ---- where the notes are. With .struct a note has two places, the chord and the rhythm. The rhythm comes later
  // and says how long it is
  let code = '';
  const spots = [],
    turns = [],
    places = score.notes.map(() => []),
    lengths = [],
    mirror = [];
  for (const p of pieces) {
    if (p === TURN) {
      turns.push(code.length);
      continue;
    }
    if (p.names)
      [...p.text.matchAll(/[a-z][a-z\d#-]*/g)].forEach((m, k) => {
        for (const [note, long] of p.names[k]) {
          places[note].push(spots.length / 2);
          lengths[note] = +long.toFixed(3);
          // backwards every bar is mirrored, and a note belongs to the bar in which it ends
          const swings = late && !p.block.stiff,
            start = swings ? even(score.notes[note][0], swing) : score.notes[note][0],
            d = split(start),
            from = (Math.round((start * d) / 100) * 100) / d,
            to = from + long / p.block.clip,
            back = (2 * Math.ceil((to - 0.6) / bar) - 1) * bar - to;
          mirror[note] = +(swings ? bend(back, swing) : back).toFixed(3);
        }
        spots.push(code.length + m.index, code.length + m.index + m[0].length);
      });
    code += p.text ?? p;
  }
  return {
    ...score,
    code,
    spots,
    lengths,
    mirror,
    turns,
    notes: score.notes.map((n, i) => [...n.slice(0, 6), ...places[i]]),
  };
}

// The code in pieces, for the page: [text, number of the spot or -1, true if a small change made it]. song: a score
// with code, and the switches fast, back and synth of music.js.
export function parts({ code, spots, turns = [code.length], fast, back, synth, lines }) {
  const out = [],
    cuts = [];
  let at = 0;
  for (let i = 0; i < spots.length; i += 2)
    cuts.push([spots[i], spots[i + 1], [code.slice(spots[i], spots[i + 1]), i / 2]]);
  if (fast) {
    const [, tempo] = /^setcpm\(([\d.]+)/.exec(code);
    cuts.push([7, 7 + tempo.length, [digits(tempo * 1.5), -1, true]]);
  }
  if (synth)
    for (const m of code.matchAll(lines ? /(?<=\.sound\()"\w+"\)/g : /"piano"\)/g))
      cuts.push([m.index, m.index + m[0].length, ['"sawtooth"', -1, true], [')', -1], ['.lpf(1500)', -1, true]]);
  if (back)
    for (const t of turns) cuts.push([t, t, ...(t === code.length ? [['\n  ', -1]] : []), ['.rev()', -1, true]]);
  for (const [from, to, ...texts] of cuts.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    if (from > at) out.push([code.slice(at, from), -1]);
    out.push(...texts);
    at = to;
  }
  if (at < code.length) out.push([code.slice(at), -1]);
  return out;
}

// poem(song): the same pieces line by line, without indentation and empty lines, for the large view of the whole sheet.
// The converter writes several bars on one line. Such a line is broken at the end of every bar, and a bar that is
// still too long at a gap.
const ROW = 38;
const signs = (line) => line.reduce((n, [text]) => n + text.length, 0);

export function poem(s) {
  const lines = [[]];
  for (const [text, ...rest] of parts(s))
    text.split('\n').forEach((x, k) => {
      if (k) lines.push([]);
      if (!lines.at(-1).length) x = x.trimStart();
      if (x) lines.at(-1).push([x, ...rest]);
    });
  return lines.flatMap((line) => (signs(line) > ROW ? broken(line) : [line])).filter((line) => line.length);
}

function broken(line) {
  const words = [[]];
  let depth = 0; // a word ends at a gap, or before the next function in a chain
  for (const [text, i, changed] of line) {
    const bits = i < 0 && !changed ? text.split(/(?<= )|(?<=\))(?=\.)/) : [text];
    bits.forEach((x, k) => {
      if (k) words.push([]);
      words.at(-1).push([x, i, changed]);
      if (i < 0) depth += x.split('[').length - x.split(']').length;
      if (x.endsWith(' ')) {
        words.at(-1).bar = !depth && x.includes(']');
        words.push([]);
      }
    });
  }
  const out = [];
  let ends = true;
  for (const w of words.filter((x) => x.length)) {
    if (ends || signs(out.at(-1)) + signs(w) > ROW) out.push([]);
    out.at(-1).push(...w);
    ends = !!w.bar;
  }
  return out;
}
