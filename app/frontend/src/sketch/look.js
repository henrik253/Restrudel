// look.js: the rules by which a song draws its own picture. No chance and no list of songs: the same notes always give the same picture.
// 1. How the song is built chooses the formula.   2. The melody has so many different tones: the nearest prime is the number of petals.   3. The line of the melody is the edge of every petal.
// 4. The key chooses the colours: the circle of fifths lies on the circle of colours.   5. Speed, loudness, range, rests ... choose the numbers in the formula. They are primes and powers of the golden ratio:
//    the song decides which ones, and that keeps every figure clean.
import { KIND, measure } from './shapes.js'; import { traits, clip, up } from './traits.js';
const TAU = Math.PI * 2, PHI = 1.618033988749895, mix = (a, b, t) => a + (b - a) * t, PRIMES = [5, 7, 11, 13, 17];
// the power of the golden ratio (in quarter steps) that lies nearest to the point x of the way from a to b
const gold = (a, b, x) => PHI ** (Math.round(4 * mix(Math.log(a), Math.log(b), clip(x)) / Math.log(PHI)) / 4), pick = (list, x) => list[Math.min(list.length - 1, Math.floor(clip(x) * list.length))];
const near = (n, list) => list.reduce((a, b) => (Math.abs(b - n - .01) < Math.abs(a - n - .01) ? b : a));

// How well does every formula fit? The best one draws the song, the second best its second part.
export function fits(t) {
  const beat = up(t.drums, .15, .5), quiet = 1 - up(t.drums, .05, .35), slow = 1 - up(t.pitched, .8, 3), punch = 1 - up(t.hold, 1.12, 1.55), lone = 1 - up(t.thick, 1, 1.9);
  return {
    flower: .44 + .18 * t.smooth + .06 * up(t.poly, 2, 5),                                                              // a melody over chords: petals that open
    skin: slow * (.45 + .55 * up(t.hold, 1, 1.8)) * quiet,                                                              // long quiet tones: a skin that swings, as on a drum or on water
    frill: up(t.broken, .1, .7) * mix(.6, 1, quiet),                                                                    // chords played tone after tone: a ruffled fan
    knot: (lone * (1 - .8 * t.broken) + .5 * t.own) * mix(.2, 1, quiet) * up(t.pitched, 1, 2.2),                        // single voices that go their own way: a ribbon wound through itself
    star: punch * Math.max(beat, .9 * up(t.thick, 1.6, 2.6)) * (1 - .8 * up(t.triple, .3, .8)) * mix(.25, 1, up(t.pitched, 1, 3)),      // short and hard: paper with sharp creases
    whirl: 1.05 * up(t.triple, .3, .8) * up(t.pitched, 1, 3),                                                           // three in the time of two, swing: arms that turn
    scales: up(t.rate, 4.5, 8.5) * mix(.5, 1, up(t.hold, 1, 1.4)),                                                      // fast and dense: row upon row of scales
  };
}

// the numbers of each formula; the ranges are those in which I saw clean figures
const RECIPE = {
  flower(t, n) {      // Field and Golubitsky, "Symmetry in Chaos"; near these values their formula folds the sheet into a flower
    const L = t.wave[0] > 0 ? 1 : -1, b = n.bright; return { q: [2 + PHI ** -2, -pick([PHI + 1 / PHI, 2 + PHI ** -2, 2.5, PHI ** 2], n.long), L * gold(.146, .382, n.even), b < .36 ? -gold(.146, .382, 1 - b / .36) : gold(.146, .786, (b - .36) / .64)], e: [gold(.13, .236, n.loud), 0, 0, 0], edge: 1 };
  },
  frill(t, n) {       // leaps give points, steps give round lobes
    const c = t.leaps > .24 ? gold(.55, .90, up(t.leaps, .24, .62)) : -gold(.5, .96, 1 - up(t.leaps, 0, .24)); return { q: [c / (n.p - 1), gold(6, 2.618, n.long), gold(.2, .42, n.loud), gold(1.618, 2.95, n.even)], e: [n.high > .5 ? PHI ** -5 : 0, pick([2, 3, 5], n.wide), gold(.034, .13, n.fast), 0], edge: .5 };
  },
  knot(t, n) {        // the ribbon runs 2, 3 or 5 times round before it closes: two primes give a knot that never falls into pieces
    const w = [2, 3, 5].filter((x) => x < n.p)[clip(Math.round(clip(t.poly - 1, 0, 1.2) + 1.2 * t.own), 0, n.p > 5 ? 2 : 1)];
    return { q: [gold(.236, .48, n.wide), gold(.17, .28, n.high), gold(.618, .30, up(w, 2, 5)) * gold(.786, 1, n.long), gold(.236, 1.618, n.even)], e: [w, 1.5 * t.wave[1], 0, 0], edge: .25 };
  },
  star(t, n) { return { q: [gold(.146, .42, n.hard), (n.high < .62 ? 1 : -1) * gold(.146, .55, Math.abs(n.high - .62) / .62), gold(.146, .44, n.loud), gold(.021, .10, n.fast)], e: [pick([1, 1.5, 2, 2.5], clip(t.beside * 2.6 + .3 * n.wide)), gold(.146, .95, 1 - t.again), pick([2, 3, 5, 7], up(t.grid, 1, 5)), 0], edge: .6 }; },
  skin(t, n) { return { q: [gold(.32, .10, n.high), gold(.13, .382, n.even), gold(.034, .22, n.thick), gold(.034, .20, n.loud)], e: [pick([1, 2, 3, 5], n.wide), pick([1, 2, 3], t.smooth), pick([1, 2, 3], up(t.poly, 1, 6)), TAU * PHI ** -2 * n.long], edge: .35 }; },
  whirl(t, n) { return { q: [(t.minor ? -1 : 1) * 3.2643 * pick([1 / 3, 1 / 2, 2 / 3], n.fast), gold(.09, .236, n.hard), gold(.146, .36, n.loud), gold(.056, .42, n.high)], e: [1.4 * n.even, gold(.1, .75, n.long), 0, 0], edge: .5 }; },      // 3.2643: a golden spiral, wound up by a third, a half or two thirds
  scales(t, n) { return { q: [gold(.786, 1.13, n.long), gold(.42, .70, n.loud), pick([2, 3], n.fast), gold(.5, .034, n.high)], e: [2 * n.even, gold(.70, 1, n.wide), 0, 0], edge: .5 }; },
};
const EDGE = [.15, .11, .07, .05];      // so far may the first four waves of the melody push the edge

// The home key and its colour. Scriabin saw C red, G orange, D yellow ... each fifth one step further round the circle of colours
const HOME = { 0: 29, 7: 58, 2: 96, 9: 142, 4: 186, 11: 226, 6: 258, 1: 288, 8: 308, 3: 338, 10: 355, 5: 14 };

export function look(score) {
  const t = traits(score), f = fits(t), order = Object.keys(f).sort((a, b) => f[b] - f[a]);
  const p = near(t.voice, PRIMES), pairs = (p + 1) / 2;      // the drawing is the same on the left and on the right: p petals are (p + 1) / 2 pairs
  // the home tone paints the petal at the top; the further away a tone lies on the circle of fifths, the lower its pair
  const far = [...t.tones].sort((a, b) => Math.abs(step(a, t.key)) - Math.abs(step(b, t.key)) || step(b, t.key) - step(a, t.key)), pair = Array(12).fill(0); far.forEach((x, i) => { pair[x] = Math.round(i * (pairs - 1) / Math.max(1, far.length - 1)); });
  for (let x = 0; x < 12; x++) if (!far.includes(x)) pair[x] = pair[[1, 11, 2, 10, 3, 9].map((d) => (x + d) % 12).find((y) => far.includes(y)) ?? t.key];      // a rare tone borrows the petals of its neighbour
  const n = { p, loud: up(t.loud, .42, .86), fast: up(t.rate, 1, 9), wide: up(t.range, 14, 60), long: up(t.hold, 1, 1.9), high: up(t.middle, 44, 68), even: t.smooth, thick: up(t.thick, 1, 4), hard: clip(.55 * (1 - up(t.hold, 1, 1.6)) + .45 * up(t.leaps, .05, .5)), bright: clip((t.minor ? .1 : .55) + .45 * up(t.leaps, 0, .45)) };
  const make = (kind, k = 1) => {
    const r = RECIPE[kind](t, n); let g; const waves = t.wave.map((w, i) => clip(w * EDGE[i] * 1.6, -EDGE[i], EDGE[i]) * r.edge * k * Math.min(1, 9 / p));
    // too large, torn or empty? Then one power of the golden ratio smaller, until it fits
    for (let i = 0, s = 1; i < 7; i++, s *= PHI ** -.5) { g = measure({ kind: KIND[kind], p, q: kind === 'flower' ? [r.q[0], r.q[1], r.q[2] * s, r.q[3] * s] : kind === 'knot' ? r.q : [r.q[0] * (kind === 'whirl' ? 1 : s), ...r.q.slice(1)], e: r.e, d: waves.map((x) => x * s) }); if (g.ext > .72 && g.ext < (kind === 'knot' ? 1.75 : kind === 'flower' ? 1.24 : 1.42)) break; } g.name = kind; return g;
  };
  // the second part: the second best formula if it fits nearly as well, else the first one with the melody upside down. A ribbon stays a ribbon
  const a = make(order[0]), next = order.slice(1).find((k) => k !== 'knot' && f[k] > .62 * f[order[0]]), b = order[0] !== 'knot' && next ? make(next) : make(order[0], -1);
  if (order[0] === 'knot') { b.q = [a.q[0] * PHI ** -.75, a.q[1] * PHI ** .5, a.q[2], a.q[3] * PHI]; measure(b); }
  const from = HOME[t.key], arc = 360 * gold(.19, .382, up(t.tones.length, 5, 10)) + 40 * t.foreign, off = (h, x) => Math.abs(((h - x) % 360 + 540) % 360 - 180), warm = t.minor ? 255 : 60, to = off(from + arc / 2, warm) < off(from - arc / 2, warm) ? from + arc : from - arc;
  const rays = p * near(mix(38, 74, n.fast) / p, [3, 5, 7, 11, 13]), circles = pick([11, 13, 17, 19], n.wide), hue = pair.map((x) => x / Math.max(1, pairs - 1));
  const turns = Math.round((b.first - a.first) * p) / p, shift2 = -b.first + turns;      // both parts have a petal at the top; the shorter way from one to the other
  return { traits: t, fits: f, kind: order[0], second: b.name, a, b, p, pair, hue, wind: a.kind === KIND.knot ? a.e[0] : 1, shift2, hues: [from, to], wet: (from + to) / 2 + 180, lines: [rays, circles], all: () => ['skin', 'flower', 'whirl', 'frill', 'scales', 'star', 'knot'].map((k) => make(k)) };
}
const step = (tone, key) => { const k = ((tone - key) * 7 % 12 + 12) % 12; return k > 6 ? k - 12 : k; };
// where the colour of petal i lies: 0 at the top, 1 at the bottom, the same on the left and on the right
export const hueOf = (i, p) => Math.min(i, p - i) / Math.max(1, Math.floor(p / 2));

// The movement that belongs to each formula. bar: how many steps of the music have gone, moving on quickly at the start of each; kick: the drum or a loud tone; swell: how much sounds at the moment
export function move(g, bar, kick, swell, calm = 1) {
  const [a, b, c, d] = g.q, [w, x, y, z] = g.e, s = (k, o = 0) => Math.sin(TAU * (bar * k + o)); let q = g.q, e = g.e, turn = 0;
  switch (g.kind) {
    case KIND.flower: e = [w * (1 + .5 * calm * (swell - .4)), x, y, z]; break;
    case KIND.frill: q = [a * (1 + .22 * calm * s(.5)), b, c * (1 + .28 * calm * (kick - .3)), d]; e = [w + .035 * calm * s(.25), x, y * (.3 + 1.1 * calm * s(.5, .25)), z]; break;      // the ruffles run through each other
    case KIND.knot: q = [a * (1 + .10 * calm * s(.5)), b * (1 + .25 * calm * kick), c, d]; e = [w, x, Math.PI * bar * .5 * calm, z]; turn = TAU / g.p * bar * .25 * calm; break;      // the ribbon rolls round itself
    case KIND.star: q = [a * (1 + .30 * calm * (kick - .25)), b, c * (1 + .35 * calm * (swell - .4)), d]; e = [w, x + (1 - x) * .3 * calm * (.5 + .5 * s(.5)), y, z]; break;
    case KIND.skin: q = [a * (.25 + .75 * Math.cos(TAU * bar * .5 * calm)), b * (.4 + .6 * calm * Math.cos(TAU * bar * .25)), c * (.4 + .6 * calm * s(.5, .1)), d]; e = [w, x, y, z + 1.2 * calm * s(.25)]; break;      // a standing wave
    case KIND.whirl: q = [a * (1 + .30 * calm * s(.5)), b * (1 + .4 * calm * (kick - .3)), c, d]; e = [w - TAU * bar * .5 * calm, x, y, z]; turn = -Math.sign(a) * TAU / g.p * bar * .5 * calm; break;      // winds up and unwinds, and turns by half an arm in every step
    case KIND.scales: q = [a, b * (1 + .3 * calm * (kick - .3)), c, d]; e = [w - TAU * bar * calm, x, y, z]; break;      // in every step one row grows out of the middle
  }
  return { figure: { ...g, q, e }, turn };
}
