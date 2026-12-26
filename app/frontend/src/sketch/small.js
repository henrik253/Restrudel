// small.js: the small figure of a piece, as large as a stamp. The same formulas as the large drawing (shapes.js), but
// drawn by the processor, so a list can show many of them, also without a graphics chip. Silence is pencil: the sheet is
// folded, lit from the upper left, and drawn with a few of its rays and circles. A piece that somebody has heard has its
// colours as well.
//
//   figureOn(canvas, figure, painted)   draws it there, as soon as the page has a moment
//   engrave(figure, size, painted)      the picture as RGBA numbers, on nothing: the paper of the page shines through
//
// A list of seven is drawn while somebody types. So the work is done in small portions, and the inner loops are written
// out plainly.
import { KIND, pointOf } from './shapes.js';
import { PAPER, pigments } from './rose.js';

const TAU = Math.PI * 2,
  FOLD = 2.2, // as deep as the large drawing at rest
  TILT = -0.42,
  FAR = 3.2,
  LAMP = [-0.516, 0.615, 0.596],
  EMPTY = -9;
const clip = (x) => (x < 0 ? 0 : x > 1 ? 1 : x),
  soft = (a, b, x) => {
    x = clip((x - a) / (b - a));
    return x * x * (3 - 2 * x);
  };

// the tooth of the paper: the same place always gives the same number, 0 to 1
const GRAIN = Float32Array.from({ length: 4096 }, (_, i) => {
  const n = Math.imul((i + 1) ^ (i << 7), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
});

/**
 * The folded sheet as a net of points, seen from the front: where they lie on the picture (X, Y from -1 to 1), how near
 * they are (Z), how much light falls on them, and their place in the colours of the song. One petal is computed, the
 * others are the same one turned.
 */
function net({ kind: name, p, q, e, d }) {
  const kind = KIND[name],
    flower = kind === KIND.flower,
    knot = kind === KIND.knot,
    g = { kind, p, q, e: [...e], d },
    wind = knot ? e[0] : 1,
    own = knot || kind === KIND.whirl,
    each = 2 * Math.max(5, Math.round(66 / p)),
    round = p * each,
    rows = knot ? 8 : 18,
    all = rows * round;
  // the highest place of the edge, see measure() in shapes.js
  if (flower) {
    g.e[1] = 0;
    for (let k = 0; k <= 44; k++) {
      let edge = 0;
      for (let i = 0; i < 4; i++) edge += d[i] * Math.cos((((i + 1) * k) / 44) * Math.PI);
      g.e[1] = Math.max(g.e[1], edge);
    }
  }
  const petal = new Float32Array(rows * each * 3);
  let ext = 1e-6;
  for (let i = 0; i < rows; i++)
    for (let k = 0; k < each; k++) {
      const [x, y, z] = pointOf(g, i / (rows - 1), (k / round) * TAU, FOLD);
      petal.set([x, y, z], 3 * (i * each + k));
      ext = Math.max(ext, Math.sqrt(x * x + y * y));
    }
  // the first petal stands at the top
  let cx = 0,
    cy = 0;
  for (let i = 0; i < petal.length; i += 3) {
    const [x, y] = [petal[i], petal[i + 1]];
    if (x * x + y * y < 0.91 * ext * ext) continue;
    const a = p * Math.atan2(y, x);
    cx += Math.cos(a);
    cy += Math.sin(a);
  }
  const up = Math.PI / 2 - Math.atan2(cy, cx) / p,
    ct = Math.cos(TILT),
    st = Math.sin(TILT),
    [X, Y, Z, U, V, light, tone] = Array.from({ length: 7 }, () => new Float32Array(all));
  let reach = 0;
  for (let j = 0; j < p; j++) {
    const a = up + (j * wind * TAU) / p,
      c = Math.cos(a) / ext,
      s = Math.sin(a) / ext;
    for (let i = 0; i < rows; i++)
      for (let k = 0; k < each; k++) {
        const o = 3 * (i * each + k),
          n = i * round + j * each + k,
          x = petal[o] * c - petal[o + 1] * s,
          y = petal[o] * s + petal[o + 1] * c,
          z = petal[o + 2] / (flower ? 1 : ext) + 0.55 * (x * x + y * y - 0.45),
          v = y * ct - z * st,
          w = y * st + z * ct,
          near = FAR / (FAR - w),
          // the colour goes from the petal at the top down both sides
          turn = own ? ((j + k / each) * wind) / p : Math.atan2(y, x) / TAU + 0.75;
        U[n] = x;
        V[n] = v;
        X[n] = x * near;
        Y[n] = v * near;
        Z[n] = w;
        tone[n] = 15 * (1 - Math.abs(1 - 2 * (turn - Math.floor(turn))));
        reach = Math.max(reach, X[n] * X[n] + Y[n] * Y[n]);
      }
  }
  for (let i = 0; i < rows; i++)
    for (let k = 0; k < round; k++) {
      const a = Math.min(rows - 1, i + 1) * round + k,
        b = Math.max(0, i - 1) * round + k,
        c = i * round + (k + 1 === round ? 0 : k + 1),
        o = i * round + (k ? k : round) - 1,
        ux = U[a] - U[b],
        uy = V[a] - V[b],
        uz = Z[a] - Z[b],
        vx = U[c] - U[o],
        vy = V[c] - V[o],
        vz = Z[c] - Z[o],
        nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx,
        len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      light[i * round + k] = clip(((nx * LAMP[0] + ny * LAMP[1] + nz * LAMP[2]) / len) * (nz < 0 ? -1 : 1));
    }
  return { p, each, round, rows, knot, X, Y, Z, light, tone, reach: Math.sqrt(reach) };
}

/** Every yield is a place where the page may do something else. */
function* portions(figure, size, painted) {
  const { p, each, round, rows, knot, X, Y, Z, light, tone, reach } = net(figure);
  yield;
  const half = size / 2,
    scale = (half - 2) / reach,
    n = size * size,
    deep = new Float32Array(n).fill(EMPTY),
    lit = new Float32Array(n),
    hue = new Float32Array(n),
    lead = new Float32Array(n);
  for (let i = 0; i < X.length; i++) {
    X[i] = half + X[i] * scale;
    Y[i] = half - Y[i] * scale;
  }

  // 1. the sheet, triangle by triangle: which part of it lies in front, how it is lit, which colour it has
  const lay = (a, b, c) => {
    const ax = X[a],
      ay = Y[a],
      bx = X[b] - ax,
      by = Y[b] - ay,
      cx = X[c] - ax,
      cy = Y[c] - ay,
      area = bx * cy - cx * by;
    if (area < 1e-6 && area > -1e-6) return;
    const x0 = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx))),
      x1 = Math.min(size - 1, Math.floor(ax + Math.max(0, bx, cx))),
      y0 = Math.max(0, Math.ceil(ay + Math.min(0, by, cy))),
      y1 = Math.min(size - 1, Math.floor(ay + Math.max(0, by, cy))),
      vx = cy / area,
      wx = -by / area,
      zb = Z[b] - Z[a],
      zc = Z[c] - Z[a];
    for (let y = y0; y <= y1; y++) {
      let v = ((x0 - ax) * cy - cx * (y - ay)) / area,
        w = (bx * (y - ay) - (x0 - ax) * by) / area;
      for (let i = y * size + x0, end = y * size + x1; i <= end; i++, v += vx, w += wx) {
        if (v < -1e-4 || w < -1e-4 || v + w > 1.0001) continue;
        const z = Z[a] + v * zb + w * zc;
        if (z <= deep[i]) continue;
        deep[i] = z;
        lit[i] = light[a] + v * (light[b] - light[a]) + w * (light[c] - light[a]);
        hue[i] = tone[a];
      }
    }
  };
  const ring = (i) => {
    for (let k = 0; k < round; k++) {
      const a = i * round + k,
        b = k + 1 === round ? i * round : a + 1;
      lay(a, b, a + round);
      lay(b, b + round, a + round);
    }
  };
  for (let i = 0; i + 1 < rows; i++) {
    ring(i);
    yield;
  }

  // 2. the pencil: some rays and circles, as far as nothing lies in front of them
  const line = (a, b, press) => {
    const dx = X[b] - X[a],
      dy = Y[b] - Y[a],
      far = Math.sqrt(dx * dx + dy * dy),
      steps = Math.ceil(far * 1.3),
      dark = ((press * far) / steps) * (1.5 - 0.55 * (light[a] + light[b]));
    for (let s = 0; s < steps; s++) {
      const u = (s + 0.5) / steps,
        x = X[a] + dx * u,
        y = Y[a] + dy * u,
        i = (y | 0) * size + (x | 0);
      if (Z[a] + (Z[b] - Z[a]) * u < deep[((y + 0.5) | 0) * size + ((x + 0.5) | 0)] - 0.07) continue;
      const fx = x - (x | 0),
        fy = y - (y | 0);
      lead[i] += dark * (1 - fx) * (1 - fy);
      lead[i + 1] += dark * fx * (1 - fy);
      lead[i + size] += dark * (1 - fx) * fy;
      lead[i + size + 1] += dark * fx * fy;
    }
  };
  for (let i = knot ? 2 : 3; i + 1 < rows; i += knot ? 2 : 3) {
    for (let k = 0; k < round; k++) line(i * round + k, k + 1 === round ? i * round : i * round + k + 1, 0.5);
    yield;
  }
  // like on polar paper only few lines run to the middle
  const rays = p > 9 ? 2 : 4;
  for (let j = 0; j < p * rays; j++) {
    const k = Math.round((j * each) / rays);
    for (let i = knot ? 0 : j % rays ? 4 : 2; i + 1 < rows; i++) line(i * round + k, (i + 1) * round + k, 0.5);
    if (j % 8 === 7) yield;
  }

  // 3. all of it on paper, and the outline: where one part of the sheet ends in front of another, or of the paper
  const out = new Uint8ClampedArray(n * 4),
    [r, g, b] = PAPER.lead,
    [pr, pg, pb] = PAPER.paper,
    paint = painted ? pigments(...figure.hues) : null;
  const gap = (z, i) => {
    const step = Math.abs((deep[i] > EMPTY ? deep[i] : -1.4) - z);
    return step < 0.05 ? 0 : step > 0.16 ? 1 : soft(0.05, 0.16, step);
  };
  const row = (y) => {
    for (let x = 1, i = y * size + 1; x + 1 < size; x++, i++) {
      const there = deep[i] > EMPTY,
        z = there ? deep[i] : -1.4,
        rim = (gap(z, i - 1) + gap(z, i + 1) + gap(z, i - size) + gap(z, i + size)) * 0.36;
      if (!there && rim === 0) continue;
      const grain = GRAIN[(y & 63) * 64 + (x & 63)],
        dark = there ? 1 - lit[i] : 0,
        // graphite only catches the high places of the paper
        a = clip(
          (1 - (1 - (rim < 0.98 ? rim : 0.98)) * (1 - (lead[i] < 1 ? lead[i] : 1))) * (0.7 + 0.4 * grain) +
            0.34 * soft(0.3, 1.05, dark) * (0.6 + 0.7 * grain),
        );
      if (!paint || !there) {
        out[4 * i] = 255 * r;
        out[4 * i + 1] = 255 * g;
        out[4 * i + 2] = 255 * b;
        out[4 * i + 3] = 255 * a;
        continue;
      }
      // water colour lets the paper through: so much of every colour of the paper is left
      const c = 3 * ((hue[i] + 0.5) | 0),
        wash = -1.7 * (0.7 + 0.5 * dark) * (0.8 + 0.35 * grain),
        tr = Math.exp(wash * (1 - paint[c])),
        tg = Math.exp(wash * (1 - paint[c + 1])),
        tb = Math.exp(wash * (1 - paint[c + 2])),
        least = Math.min(tr, tg, tb),
        all = a + (1 - a) * (1 - least);
      out[4 * i] = (255 * (r * a + (1 - a) * pr * (tr - least))) / all;
      out[4 * i + 1] = (255 * (g * a + (1 - a) * pg * (tg - least))) / all;
      out[4 * i + 2] = (255 * (b * a + (1 - a) * pb * (tb - least))) / all;
      out[4 * i + 3] = 255 * all;
    }
  };
  for (let y = 1; y + 1 < size; y++) {
    row(y);
    if (y % 8 === 7) yield;
  }
  return out;
}

export function engrave(figure, size, painted = false) {
  const work = portions(figure, size, painted);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

// ---------------------------------------------------------------- one after another, beside everything else
// Five milliseconds of work, then a rest in which the page can draw a frame, scroll, or take the next letter. Where the
// page itself is so slow that the next turn comes late, the work may take a fifth of that time as well
const PORTION = 5,
  MOST = 90,
  REST = 4,
  FIRST = 16, // the words are to be seen before the first figure begins
  jobs = [];
let waits = 0,
  due = 0;

const after = (ms) => {
  if (waits) return;
  due = performance.now() + ms;
  waits = setTimeout(some, ms);
};

function some() {
  waits = 0;
  const now = performance.now(),
    until = now + Math.min(MOST, Math.max(PORTION, (now - due) / 5));
  while (jobs.length && performance.now() < until) {
    const { canvas, work } = jobs[0];
    // the list has gone on meanwhile
    if (!canvas.isConnected) {
      jobs.shift();
      continue;
    }
    const { done, value } = work.next();
    if (!done) continue;
    jobs.shift();
    canvas.getContext('2d').putImageData(new ImageData(value, canvas.width), 0, 0);
    canvas.classList.add('drawn');
  }
  if (jobs.length) after(REST);
}

export function figureOn(canvas, figure, painted = false) {
  const old = jobs.findIndex((job) => job.canvas === canvas);
  if (old >= 0) jobs.splice(old, 1);
  jobs.push({ canvas, work: portions(figure, canvas.width, painted) });
  after(FIRST);
}
