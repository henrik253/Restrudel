// traits.js: what kind of song is this? It reads the notes of one loop and measures them. Nothing here is chance: the
// same song always gives the same numbers.
// up: 0 at a, 1 at b
export const clip = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  up = (x, a, b) => clip((x - a) / (b - a));
// Krumhansl: how well every tone fits a key
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const like = (a, b) => {
  const m = (v) => v.reduce((x, y) => x + y) / v.length,
    x = m(a),
    y = m(b);
  let s = 0,
    p = 0,
    q = 0;
  for (let i = 0; i < a.length; i++) {
    s += (a[i] - x) * (b[i] - y);
    p += (a[i] - x) ** 2;
    q += (b[i] - y) ** 2;
  }
  return s / Math.sqrt(p * q || 1);
};
// steps on the circle of fifths from home, -5 to 6
export const fifths = (tone, key) => {
  const k = ((((tone - key) * 7) % 12) + 12) % 12;
  return k > 6 ? k - 12 : k;
};

// s: a score (see README.md): bars, beat, bpm, notes [start, length, pitch, loudness, melody] in hundredths of a beat
export function traits(s) {
  const beats = s.bars * s.beat,
    sec = 60 / s.bpm,
    all = s.notes
      .map(([b, d, p, v, lead]) => ({ b: b / 100, d: d / 100, p, v: v / 100, lead: !!lead }))
      .sort((x, y) => x.b - y.b || x.p - y.p);
  const notes = all.filter((n) => n.p >= 0),
    drums = all.filter((n) => n.p < 0),
    sum = (l, f) => l.reduce((a, x) => a + f(x), 0),
    mean = (l, f, no = 0) => (l.length ? sum(l, f) / l.length : no);
  // tones that begin together
  const hits = (list) => {
      const out = [];
      for (const n of list) {
        const h = out.at(-1);
        if (h && n.b - h.b < 0.04) {
          h.n.push(n);
          h.v = Math.max(h.v, n.v);
        } else out.push({ b: n.b, v: n.v, n: [n] });
      }
      return out;
    },
    H = hits(notes),
    X = hits(all);
  // the finest beat that carries the song: the smallest grid on which nine of ten tones begin
  let grid = 1;
  for (const g of [1, 2, 3, 4, 6, 8, 12]) {
    const per = s.beat * g;
    if (Math.abs(per - Math.round(per)) > 0.01) continue;
    grid = g;
    if (sum(X, (h) => (Math.abs(h.b * g - Math.round(h.b * g)) < 0.07 * g ? h.v : 0)) >= 0.9 * sum(X, (h) => h.v))
      break;
  }
  const pulses = Math.round(s.beat * grid);
  // which tones, and how much of each
  const chroma = Array(12).fill(0);
  for (const n of notes) chroma[n.p % 12] += Math.min(n.d, 2) * n.v;
  const total = sum(chroma, (x) => x) || 1;
  for (let i = 0; i < 12; i++) chroma[i] /= total;
  let key = s.key ?? 0,
    minor = s.minor ?? false;
  if (s.key === undefined) {
    let best = -9;
    for (let k = 0; k < 12; k++)
      for (const [m, prof] of [
        [false, MAJOR],
        [true, MINOR],
      ]) {
        const c =
          like(
            chroma.map((_, i) => chroma[(i + k) % 12]),
            prof,
          ) +
          (notes.length && notes.filter((n) => n.b < 0.5).reduce((a, n) => (n.p < a.p ? n : a), notes[0]).p % 12 === k
            ? 0.06
            : 0);
        if (c > best) {
          best = c;
          key = k;
          minor = m;
        }
      }
  }
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11],
    foreign = sum(chroma, (x) => x) - scale.reduce((a, i) => a + chroma[(key + i) % 12], 0);
  // from the flat side over home to the sharp side
  const tones = chroma
    .map((x, i) => [x, i])
    .filter(([x]) => x > 0.018)
    .map(([, i]) => i)
    .sort((a, b) => fifths(a, key) - fifths(b, key));
  // how many sound at the same time, how long they are held, how they move
  const ends = Math.max(beats, ...notes.map((n) => n.b + n.d)),
    step = 0.125;
  let some = 0,
    many = 0;
  for (let t = step / 2; t < ends; t += step) {
    const c = notes.filter((n) => n.b <= t && n.b + n.d > t).length;
    if (c) {
      some++;
      many += c;
    }
  }
  const gap = (i) => (i + 1 < H.length ? H[i + 1].b : H[0].b + beats) - H[i].b,
    hold = mean(
      H.map((h, i) => clip(Math.max(...h.n.map((n) => n.d)) / Math.max(0.1, gap(i)), 0, 2.5)),
      (x) => x,
      1,
    );
  const line = notes.some((n) => n.lead) ? notes.filter((n) => n.lead) : H.map((h) => h.n.at(-1)),
    steps = line.slice(1).map((n, i) => Math.abs(n.p - line[i].p)),
    low = notes.length ? Math.min(...notes.map((n) => n.p)) : 48,
    high = notes.length ? Math.max(...notes.map((n) => n.p)) : 60;
  let broken = 0;
  for (let i = 1; i < H.length; i++)
    if (
      H[i].n.length === 1 &&
      H[i - 1].n.length === 1 &&
      Math.abs(H[i].n[0].p - H[i - 1].n[0].p) > 2 &&
      H[i].b - H[i - 1].b < 0.6
    )
      broken++;
  // does a bar come back? the likeness of every bar with the most similar one before it
  const bars = Array.from({ length: s.bars }, () => new Set());
  for (const n of all)
    bars[clip(Math.floor(n.b / s.beat + 1e-6), 0, s.bars - 1)].add(Math.round((n.b % s.beat) * 12) + '/' + n.p);
  const same = (a, b) => {
    let k = 0;
    for (const x of a) if (b.has(x)) k++;
    return k / (a.size + b.size - k || 1);
  };
  const again =
    s.bars < 2
      ? 1
      : mean(
          bars.slice(1).map((b, i) => Math.max(...bars.slice(0, i + 1).map((c) => same(b, c)))),
          (x) => x,
        );
  // tones beside the beat, when the next beat stays empty
  const on = new Set(X.map((h) => Math.round(h.b * 12))),
    beside =
      sum(X, (h) => {
        const q = Math.round(h.b * 12) % 12;
        return q && !on.has(Math.round(h.b * 12) - q + 12) ? h.v : 0;
      }) / (sum(X, (h) => h.v) || 1);
  const triple =
    sum(X, (h) => {
      const q = Math.round(h.b * 12) % 12;
      return q === 4 || q === 8 ? h.v : 0;
    }) /
    (sum(X, (h) => {
      const q = Math.round(h.b * 12) % 12;
      return q ? h.v : 0;
    }) || 1);
  // two or more lines of their own: moments in which one tone begins while another, not of the same chord, is held
  let own = 0;
  for (const h of H) if (h.n.length === 1 && notes.some((n) => n.b < h.b - 0.04 && n.b + n.d > h.b + 0.05)) own++;
  // the melody as a line from 0 to 1 over the whole loop, and its first four waves
  const curve = Array.from({ length: 64 }, (_, i) => {
      const t = ((i + 0.5) / 64) * beats;
      let v = line[0]?.p ?? 60;
      for (const n of line) if (n.b <= t) v = n.p;
      return v;
    }),
    mid = mean(curve, (x) => x),
    far = Math.max(3, ...curve.map((x) => Math.abs(x - mid))),
    wave = [1, 2, 3, 4].map(
      (k) =>
        2 *
        mean(
          curve.map((x, i) => ((x - mid) / far) * Math.cos((Math.PI * k * (i + 0.5)) / 64)),
          (x) => x,
        ),
    );
  const spread = (f) => {
    const l = notes.map(f),
      m = mean(l, (x) => x);
    return Math.sqrt(mean(l, (x) => (x - m) ** 2));
  };
  return {
    beats,
    sec,
    pulses,
    grid,
    key,
    minor,
    tones,
    chroma,
    foreign: clip(foreign),
    low,
    high,
    curve: curve.map((x) => clip((x - low) / (high - low || 1))),
    wave,
    rate: X.length / (beats * sec),
    pitched: H.length / (beats * sec),
    drums: drums.length / (drums.length + H.length || 1),
    thick: mean(H, (h) => h.n.length, 1),
    poly: many / (some || 1),
    full: (some * step) / ends,
    hold,
    broken: broken / (H.length || 1),
    smooth: steps.length ? steps.filter((x) => x <= 2 && x).length / steps.length : 0,
    leaps: steps.length ? steps.filter((x) => x >= 5).length / steps.length : 0,
    still: steps.length ? steps.filter((x) => !x).length / steps.length : 0,
    voice: new Set(line.map((n) => n.p)).size,
    again,
    beside,
    triple,
    own: own / (H.length || 1),
    middle: sum(notes, (n) => n.p * n.d * n.v) / (sum(notes, (n) => n.d * n.v) || 1),
    loud: mean(all, (n) => n.v, 0.7),
    range: high - low,
    scatter: spread((n) => n.p),
  };
}
