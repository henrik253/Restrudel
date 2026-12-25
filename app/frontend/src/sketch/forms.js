// forms.js: what the lines of the drawing become when the sheet is unrolled: a sound wave, then the five lines of a
// stave. The notes on it, their names and the code are written by hand (marks.js). plan: where every ray and every
// circle goes in each shape (x0, y0, x1, y1).
import { clamp, mix, song } from './music.js';
import { INK, WET, BLUE, LEAD } from './marks.js';
const STEP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6],
  NAME = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
// step 0 = the lowest line, e4
export const step = (p) => 7 * (Math.floor(p / 12) - 5) + STEP[p % 12] - 2,
  name = (p) => NAME[p % 12] + (Math.floor(p / 12) - 1);

// half, high: the room, in halves of the shorter side of the screen (unit, in pixels)
export function createForms({
  piece = song('elise'),
  half,
  high,
  unit,
  narrow,
  rays,
  rings = 21,
  seconds = 6,
  marks,
  pickup = 0.5,
}) {
  const plan = new Float32Array(256 * 6 * 4),
    line = (row, i, ...p) => plan.set(p, (row * 256 + i) * 4),
    U = unit / 2,
    HW = half * U;
  // 1. the wave: every ray becomes one bar, as high as the music is loud; the circles run along it
  const loud = Math.min(high * 0.8, 0.46),
    env = Array.from({ length: rays }, (_, i) => {
      const t = ((i + 0.5) / rays) * seconds;
      let e = 0;
      for (const n of piece.list) {
        const g = t - n.t;
        if (g > -0.03 && g < 3) e += n.v * Math.exp(-Math.max(0, g) / 0.42) * (g < 0 ? 0.6 : 1);
      }
      return e * (0.66 + 0.34 * Math.sin(i * 2.399) ** 2);
    }),
    top = Math.max(...env);
  env.forEach((e, i) => {
    const x = -half + (2 * half * (i + 0.5)) / rays,
      h = 0.03 + loud * (e / top) ** 0.85;
    line(0, i, x, -h, x, h);
  });
  const small = narrow ? 11 : 14;
  marks.group('wave', (p) => {
    const y = loud * U + 21,
      every = narrow ? 1 : 0.5;
    p.arrow(-HW - 5, y, HW + 8, y, { w: 1, ink: BLUE });
    for (let t = 0; t <= seconds + 0.01; t += every) {
      const x = -HW + (2 * HW * t) / seconds,
        full = t % 1 === 0;
      p.line(x, y - (full ? 5 : 3), x, y + (full ? 5 : 3), { w: 1, ink: BLUE, shake: 0.3 });
      if (full) p.text(t + (t === seconds ? ' s' : ''), x, y + small + 9, small, { align: t === seconds ? 0.8 : 0.5 });
    }
    p.text('F\u00fcr Elise, the first six seconds', 0, -loud * U - 21, small, { align: 0.5 });
  });
  // 2. the first notes of the melody, as they stand in the score: heads, stems, beams, sharps
  const lead = piece.list.filter((n) => n.lead).slice(0, narrow ? 9 : 17),
    g = Math.min(high * U * 0.24, HW * (narrow ? 0.112 : 0.058)),
    y = (s) => ((4 - s) * g) / 2,
    long = (n) => n.d / piece.sec,
    bars = lead.map((n) => Math.floor((n.b - pickup) / piece.beat + 1e-6)),
    black = (n) => [1, 3, 6, 8, 10].includes(n.p % 12);
  // room in an engraver's way: a note twice as long gets half as much again; bar lines, signs and rests get a place
  // of their own
  const gaps = [];
  lead.forEach((n, i) => {
    const m = lead[i - 1];
    gaps.push(
      i
        ? (long(m) / 0.25) ** 0.5 +
            (n.b - m.b - long(m) > 0.1 ? 1.25 : 0) +
            (bars[i] !== bars[i - 1] ? 0.55 : 0) +
            (black(n) ||
            (m && lead.slice(0, i).some((k, j) => bars[j] === bars[i] && black(k) && step(k.p) === step(n.p)))
              ? 0.32
              : 0)
        : 0,
    );
  });
  const sum = gaps.reduce((a, b) => a + b, 0),
    left = -HW + (narrow ? 4.3 : 4.6) * g,
    room = HW - (narrow ? 1.1 : 1.6) * g - left,
    X = [];
  let done = 0;
  for (const w of gaps) X.push(left + (room * (done += w)) / sum);
  marks.group('notes', (p) => {
    const groups = [],
      o = { ink: INK };
    let bar = bars[0],
      last = null,
      seen = {};
    const heads = [];
    // the clef: one long stroke round the line of the g
    const C = [
        [0.12, -0.42],
        [-0.36, -0.12],
        [-0.14, 0.52],
        [0.52, 0.58],
        [0.92, -0.02],
        [0.62, -0.8],
        [-0.18, -1.0],
        [-0.98, -0.52],
        [-1.08, 0.42],
        [-0.48, 1.5],
        [0.24, 2.45],
        [0.55, 3.45],
        [0.36, 4.35],
        [0.08, 4.6],
        [-0.16, 4.05],
        [-0.12, 3],
        [0.1, 1],
        [0.31, -1.15],
        [0.33, -2.1],
        [0, -2.62],
        [-0.48, -2.45],
        [-0.52, -2.05],
      ],
      K = [];
    for (let i = 0; i < C.length - 1; i++)
      for (let j = 0; j < 4; j++) {
        const t = j / 4,
          a = C[Math.max(0, i - 1)],
          b = C[i],
          c = C[i + 1],
          e = C[Math.min(C.length - 1, i + 2)],
          q = (m) =>
            0.5 *
            (2 * b[m] +
              (c[m] - a[m]) * t +
              (2 * a[m] - 5 * b[m] + 4 * c[m] - e[m]) * t * t +
              (3 * b[m] - a[m] - 3 * c[m] + e[m]) * t ** 3);
        K.push(-HW + 1.7 * g + q(0) * g, y(2) - q(1) * g);
      }
    p.stroke(K, { ...o, w: Math.max(1.5, g * 0.15), shake: 0.5 });
    lead.forEach((n, i) => {
      const b = bars[i],
        len = long(n),
        short = len < 0.3,
        s = step(n.p),
        x = X[i],
        sharp = black(n),
        rest = i && n.b - lead[i - 1].b - long(lead[i - 1]) > 0.1;
      if (rest) {
        const q = mix(X[i - 1], x, 0.6);
        heads.push(() => {
          p.line(q + g * 0.38, y(5.4), q - g * 0.22, y(-0.4), { ...o, w: Math.max(1.1, g * 0.08) });
          for (const e of [5, 3]) {
            const a = q + g * (0.34 - (5.4 - e) * 0.055);
            p.stroke([a, y(e), a - g * 0.34, y(e) + g * 0.22, a - g * 0.62, y(e) - g * 0.02], { ...o, w: g * 0.12 });
            p.head(a - g * 0.6, y(e) - g * 0.02, g * 0.42, o);
          }
        });
      }
      if (b !== bar) {
        const at = x - (sharp ? 1.75 : 1.05) * g;
        heads.push(() => p.line(at, -2 * g, at, 2 * g, { ...o, w: 1.1 }));
        bar = b;
        seen = {};
      }
      const sign = sharp && !seen[s] ? '#' : !sharp && seen[s] === '#' ? 'n' : '';
      if (sign || sharp) seen[s] = sharp ? '#' : 'n';
      heads.push(() => {
        const a = x - g * 1.0,
          q = y(s),
          u = g * 0.29,
          go = (x0, y0, x1, y1, w) =>
            p.line(a + x0 * u, q + y0 * u, a + x1 * u, q + y1 * u, { ...o, w: Math.max(1.1, w * g), shake: 0.4 });
        if (sign === '#') {
          go(-0.45, -2.6, -0.45, 2.9, 0.07);
          go(0.55, -2.9, 0.55, 2.6, 0.07);
          go(-1.15, -0.7, 1.25, -1.35, 0.13);
          go(-1.15, 1.35, 1.25, 0.7, 0.13);
        } else if (sign) {
          go(-0.55, -3, -0.55, 1.3, 0.07);
          go(-0.55, -0.8, 0.55, -1.3, 0.13);
          go(0.55, -1.3, 0.55, 3, 0.07);
          go(-0.55, 1.3, 0.55, 0.8, 0.13);
        }
        p.head(x, q, g * 1.1, o);
        for (let l = -2; l >= s; l -= 2)
          p.line(x - g * 0.95, y(l), x + g * 0.95, y(l), { ...o, w: Math.max(1, g * 0.07) });
      });
      if (short && last && last.b === b && Math.abs(n.b - last.end) < 1e-6) groups.at(-1).push({ x, s });
      else groups.push([{ x, s, flags: len < 0.3 ? 2 : len < 0.6 ? 1 : 0 }]);
      last = short ? { b, end: n.b + len } : null;
      groups.at(-1).upto = heads.length;
    });
    // stems point away from the middle; short notes that belong together hang on one beam (two strokes for a
    // sixteenth)
    let k = 0;
    for (const G of groups) {
      while (k < G.upto) heads[k++]();
      const mean = G.reduce((a, n) => a + n.s, 0) / G.length,
        up = mean < 4,
        d = up ? 1 : -1,
        side = (n) => n.x + d * g * 0.52,
        end = y(up ? Math.max(...G.map((n) => n.s)) + 6 : Math.min(...G.map((n) => n.s)) - 6),
        slope =
          G.length > 1
            ? ((clamp((G.at(-1).s - G[0].s) * 0.02, -0.1, 0.1) * -g * G.length) / Math.max(1, G.at(-1).x - G[0].x)) * 2
            : 0,
        tip = (x) => end + (x - G[0].x) * slope,
        w = Math.max(1.2, g * 0.085);
      for (const n of G)
        p.line(side(n), y(n.s) - d * g * 0.1, side(n), G.length > 1 ? tip(n.x) : end, {
          ...o,
          w,
          even: true,
          shake: 0.5,
        });
      if (G.length > 1)
        for (const e of [0, 0.72])
          p.line(
            side(G[0]) - w / 2,
            tip(G[0].x) + d * (e + 0.19) * g,
            side(G.at(-1)) + w / 2,
            tip(G.at(-1).x) + d * (e + 0.19) * g,
            { ...o, w: g * 0.38, even: true, shake: 0.5 },
          );
      else
        for (let f = 0; f < G[0].flags; f++) {
          const a = side(G[0]),
            e = end + d * f * g * 0.8;
          p.stroke(
            [
              a,
              e,
              a + g * 0.1,
              e + d * g * 0.6,
              a + g * 0.66,
              e + d * g * 1.25,
              a + g * 0.8,
              e + d * g * 1.8,
              a + g * 0.62,
              e + d * g * 2.5,
            ],
            { ...o, w: g * 0.17, shake: 0.5 },
          );
        }
    }
  });
  for (let i = 0; i < rings; i++) {
    const l = (i % 5) - 2,
      j = (((i * 0.618) % 1) - 0.5) * 0.03;
    line(4, i, -half - 0.02 + j, (l * g) / U, half + 0.02 + j, (l * g) / U);
  }
  // 3. the name of every note, and out of the names the code; the stave moves up to make room
  const code = [
      `note("${lead
        .slice(0, narrow ? 9 : 17)
        .map((n) => name(n.p))
        .join(' ')}")`,
      '.sound("piano")',
    ],
    under = 4.35 * g,
    cap = narrow ? 11 : 14,
    wide = marks.measure(code[0], 10) / 10,
    big = Math.min(narrow ? 15 : 21, (2 * HW) / wide),
    rows = [under + cap * 0.7 + 1.9 * big + (narrow ? 13 : 21), 0];
  rows[1] = rows[0] + big * 1.9;
  const up = (rows[1] + big * 0.4 - 2.6 * g) / 2; // so far the stave moves up, in pixels
  marks.group('code', (p) => {
    lead.forEach((n, i) => {
      p.line(X[i], Math.max(y(step(n.p)) + g * 0.8, under - cap * 1.9), X[i], under - cap * 0.55, {
        ink: BLUE,
        w: 1,
        shake: 0.4,
      });
      p.text(name(n.p), X[i], under + cap * 0.7, cap, { align: 0.5 });
    });
    p.wait(55);
    const x = -HW + Math.max(0, HW - (wide * big) / 2),
      s = lead.map((n) => name(n.p));
    p.text(code[0], x, rows[0], big, { ink: INK, w: Math.max(1.4, big * 0.13) });
    p.text(code[1], x + big * 1.4, rows[1], big, { ink: INK, w: Math.max(1.4, big * 0.13) });
  });
  for (let i = 0; i < rings; i++) {
    const l = (i % 5) - 2,
      j = (((i * 0.618) % 1) - 0.5) * 0.03;
    line(5, i, -half - 0.02 + j, (l * g) / U + up / U, half + 0.02 + j, (l * g) / U + up / U);
  }
  for (let i = 0; i < rays; i++) {
    const x = -half + (2 * half * (i + 0.5)) / rays,
      l = (((i % 5) - 2) * g) / U;
    line(1, i, x, l, x, l);
    line(2, i, x, l + up / U, x, l + up / U);
  }
  return { plan, up: up / U, code };
}
