// lace.js: what a song leaves on the paper round its drawing. Every step of the music (about two seconds) becomes one
// ring, and every ring is one pure curve:
//     r = R * exp(h * (a cos pt + b cos 2pt + c cos 3pt))
// a, b and c are the first three waves of the melody in this step, p is the number of petals. As the ring grows
// outwards, the curve opens into 2, 3, 5 or 7 strands, turned against each other by equal angles.
// With every further step each strand moves on by one place. The number of strands is a prime, so they always stand
// evenly again when they arrive: that is what makes this a braid.
import { clip } from './traits.js';
// each ring is larger than the next one by the root of the golden ratio
export const RINGS = 10,
  STRANDS = 7,
  PEARLS = 4,
  GROW = Math.log((1 + 5 ** 0.5) / 2) / 2;
const TAU = Math.PI * 2,
  mix = (a, b, t) => a + (b - a) * t,
  soft = (t) => {
    t = clip(t);
    return t * t * (3 - 2 * t);
  };

// one entry for every step of the loop. s: a song (music.js)
export function weave(s) {
  const { look: L } = s,
    p = L.p,
    one = s.beats / s.rounds_,
    loop = Math.max(1, Math.round(one / s.step)),
    first = s.list.filter((n) => n.b < one - 1e-6),
    tones = first.filter((n) => n.p >= 0),
    leads = tones.some((n) => n.lead),
    drums = first.length > tones.length,
    rings = [];
  for (let i = 0; i < loop; i++) {
    const here = first.filter((n) => n.b >= i * s.step - 1e-6 && n.b < (i + 1) * s.step - 1e-6),
      top = here.filter((n) => n.p >= 0 && (!leads || n.lead)),
      at = (n) => n.b / s.step - i,
      N = 48;
    const line = (f) => {
        let v = null;
        for (const n of top) if (at(n) <= f + 1e-6) v = n.p;
        return v ?? top[0]?.p ?? 60;
      },
      h = Array.from({ length: N }, (_, k) => line((k + 0.5) / N)),
      mean = h.reduce((a, b) => a + b) / N,
      c = [1, 2, 3].map(
        (k) => (2 / N) * h.reduce((a, x, m) => a + (x - mean) * Math.cos((Math.PI * k * (m + 0.5)) / N), 0),
      );
    let big = 0;
    for (let k = 0; k <= 60; k++)
      big = Math.max(big, Math.abs(c.reduce((a, x, m) => a + x * Math.cos(((m + 1) * Math.PI * k) / 60), 0)));
    const on = [...new Set(here.map((n) => Math.round(at(n) * 96)))].length,
      loud = here.length ? here.reduce((a, n) => a + n.v, 0) / here.length : 0,
      want = on <= 2 ? 2 : on <= 4 ? 3 : on <= 8 ? 5 : 7,
      by = Array(12).fill(0);
    for (const n of here) if (n.p >= 0) by[n.p % 12] += n.d * n.v;
    // pearls: the strongest moments of the step. With drums the bass drum and the snare, else the loudest tones
    const strong = here
        .filter((n) => (drums ? n.p === -1 || n.p === -2 : n.p >= 0))
        .sort((a, b) => b.v - a.v || a.b - b.b),
      room = Math.min(PEARLS, Math.max(1, Math.floor(56 / (2 * p)))),
      pearls = [];
    for (const n of strong) {
      const f = at(n);
      if (pearls.length < room && !pearls.some((x) => Math.abs(x[0] - f) < 0.06))
        pearls.push([f, mix(2.6, 6.4, clip(n.v)) * (n.p === -2 ? 0.7 : 1)]);
    }
    rings.push({
      shape: big > 0.4 ? c.map((x) => x / big) : [1, 0, 0],
      high: clip(0.45 + big / 14, 0.45, 1) * mix(0.72, 1, clip(loud * 1.3)),
      strands: [2, 3, 5, 7].filter((x) => x <= want && x * p <= 60).at(-1) ?? 2,
      hue: by.some((x) => x) ? L.hue[by.indexOf(Math.max(...by))] : 0,
      loud,
      pearls,
      empty: !here.length,
    });
  }
  return { rings, loop };
}

// where all rings are at one moment. now: how many steps have gone; r0: the radius at which a ring is born; far:
// where it has faded. Writes 5 x 4 numbers for every ring
const ease = (x) => {
  x = clip(x);
  return x * x * x * (x * (6 * x - 15) + 10);
};

export function rosettes(w, now, { r0 = 0.6, far = 1.6, kick = 0, sec = 2 } = {}, out = new Float32Array(RINGS * 20)) {
  out.fill(0);
  const k0 = Math.max(0, Math.floor(now)),
    go = k0 + 0.75 * ease((now - k0) / 0.62) + 0.25 * (now - k0);
  let count = 0;
  for (let k = 0; k < RINGS; k++) {
    const j = k0 - k;
    if (j < 0) break;
    const q = w.rings[j % w.loop],
      age = now - j,
      base = Math.log(r0) + GROW * (go - j - 0.5);
    if (base > Math.log(far)) break;
    // one strand while the pen draws it; then the strands move on by one place in every step
    const n = Math.max(0, Math.floor(age) - 1),
      fan = age < 1 ? 0 : n + ease((age - 1 - n) / 0.8),
      i = 20 * k,
      fade = 1 - soft((Math.exp(base) / far - 0.62) / 0.38);
    out.set([...q.shape, GROW * 0.5 * q.high * (1 + 0.22 * kick * Math.exp(-0.7 * k))], i);
    out.set([base, q.empty ? 0 : q.strands, fan, Math.min(1, age)], i + 4);
    out.set([q.hue, fade * mix(0.75, 1, q.loud), Math.max(0, age - 1) * sec, j % 2], i + 8);
    q.pearls.forEach(([f, size], m) =>
      out.set(
        [f, size * (1 + 0.9 * Math.exp((-Math.max(0, age - f) * sec) / 0.16)) * (age > f ? 1 : 0)],
        i + 12 + 2 * m,
      ),
    );
    count = k + 1;
  }
  return { data: out, count };
}
