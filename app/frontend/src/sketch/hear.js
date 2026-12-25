// hear.js: listens to a recording and writes down a rough score of it (README.md says what a score is). Runs in the
// visitor's browser, no libraries.
//
// How it listens:
//  1. ear    Short spectra, sorted into three places for every semitone. Low tones get long windows, high tones
//            short ones.
//  2. split  Every spectrum is explained as a sum of tones with overtones and some noise. It starts with all tones
//            and makes them louder or softer until the sum fits (non-negative factorisation, Kullback-Leibler
//            distance).
//  3. onsets Moments where many bands become louder at once. There it compares the sound just after with the sound
//            just before: what was there before may stay or fade, only the rest has to be explained by new tones.
//  4. judge  Two very small neural nets look at every candidate and say how likely it is a note, a bass drum, a
//            snare or a hi-hat. They learned from invented recordings, never from real songs.
//  5. rhythm The tempo, the bar and the grid are the ones that make the found onsets most likely.
//  6. write  Notes go onto the grid, get a voice, and what would make the code unreadable is left out.

import { leading } from './lead.ts';

// tones from C1 to D7; the ear reaches from B0 to 8 kHz
const LOW = 24,
  HIGH = 98,
  PITCHES = HIGH - LOW + 1,
  SUB = 3,
  BINS = 97 * SUB;
const HARMONICS = 14,
  COLOURS = 3,
  BUMPS = 9,
  TONES = PITCHES * COLOURS + BUMPS,
  BANDS = 7;
const PAD = 0.5,
  LONGEST = 21,
  PER_SECOND = 14,
  AT_ONCE = 4;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  ln = (x) => Math.log(x + 1e-3),
  sum = (l) => {
    let s = 0;
    for (const x of l) s += x;
    return s;
  };
const bell = (d) => (Math.abs(d) < 1 ? Math.cos((Math.PI / 2) * d) ** 2 : 0),
  rank = (l, share) => Float64Array.from(l).sort()[Math.min(l.length - 1, Math.floor(l.length * share))] ?? 0;
// a long loop in short pieces, so that the page can breathe in between
const pieces = async (a, b, rest, f) => {
  for (; a < b; a += 4096) {
    f(a, Math.min(b, a + 4096));
    await rest();
  }
};
const hann = (n) => Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n));

// ---- 1. The ear ----

// A Fourier transform for n real samples (n a power of two): gives back the power of the n/2 + 1 frequencies
function createFFT(n) {
  const m = n >> 1,
    table = (f) => Float64Array.from({ length: m }, (_, k) => f((2 * Math.PI * k) / n)),
    c = table(Math.cos),
    s = table(Math.sin);
  const re = new Float64Array(m),
    im = new Float64Array(m),
    out = new Float64Array(m + 1),
    turned = new Uint32Array(m),
    win = hann(n);
  for (let i = 1; i < m; i++) turned[i] = (turned[i >> 1] >> 1) | (i & 1 ? m >> 1 : 0);
  return (x, at) => {
    for (let i = 0; i < m; i++) {
      const j = 2 * turned[i];
      re[i] = x[at + j] * win[j];
      im[i] = x[at + j + 1] * win[j + 1];
    }
    for (let i = 0; i < m; i += 2) {
      const a = re[i],
        b = im[i],
        p = re[i + 1],
        q = im[i + 1];
      re[i] = a + p;
      im[i] = b + q;
      re[i + 1] = a - p;
      im[i + 1] = b - q;
    }
    for (let h = 2; h < m; h *= 2) {
      const step = n / (2 * h);
      for (let k = 0; k < h; k++) {
        const wr = c[k * step],
          wi = -s[k * step];
        for (let i = k; i < m; i += 2 * h) {
          const j = i + h,
            p = re[j] * wr - im[j] * wi,
            q = re[j] * wi + im[j] * wr;
          re[j] = re[i] - p;
          im[j] = im[i] - q;
          re[i] += p;
          im[i] += q;
        }
      }
    }
    out[0] = (re[0] + im[0]) ** 2;
    out[m] = (re[0] - im[0]) ** 2;
    for (let k = 1; k < m; k++) {
      const j = m - k,
        ar = (re[k] + re[j]) / 2,
        ai = (im[k] - im[j]) / 2,
        br = (im[k] + im[j]) / 2,
        bi = (re[j] - re[k]) / 2;
      const xr = ar + br * c[k] + bi * s[k],
        xi = ai + bi * c[k] - br * s[k];
      out[k] = xr * xr + xi * xi;
    }
    return out;
  };
}

// Keeps every step-th sample after a low-pass. Half a second of silence goes in front and behind, so that no window
// looks past the end.
async function lower(x, step, pad, rest) {
  const n = Math.floor(x.length / step),
    out = new Float32Array(n + 2 * pad),
    half = step > 1 ? 9 * step : 0,
    m = x.length;
  const k = Float64Array.from(
    { length: half + 1 },
    (_, i) =>
      ((i ? Math.sin(((Math.PI * i) / step) * 0.92) / ((Math.PI * i) / step) : 0.92) *
        (0.5 + 0.5 * Math.cos((Math.PI * i) / (half + 1)))) /
      step,
  );
  if (step === 1) {
    out.set(x, pad);
    return out;
  }
  await pieces(0, n, rest, (a, b) => {
    for (let i = a; i < b; i++) {
      const c = i * step;
      let s = x[c] * k[0];
      if (c >= half && c + half < m) for (let j = 1; j <= half; j++) s += (x[c - j] + x[c + j]) * k[j];
      else for (let j = 1; j <= half; j++) s += ((x[c - j] ?? 0) + (x[c + j] ?? 0)) * k[j];
      out[pad + i] = s;
    }
  });
  return out;
}

// How far is this recording away from 440 Hz? The peaks of 90 spectra vote.
async function tuning(x, rate, length, rest) {
  const n = 2048,
    fft = createFFT(n),
    N = Math.min(90, Math.ceil(length / 0.1));
  let a = 0,
    b = 0,
    all = 1e-9;
  for (let i = 0; i < N; i++) {
    const P = fft(x, clamp(Math.round((PAD + ((i + 0.5) * length) / N) * rate - n / 2), 0, x.length - n));
    let m = 1e-9;
    for (let k = 30; k < 500; k++) m = Math.max(m, P[k]);
    for (let k = 38; k < 480; k++)
      if (P[k] > P[k - 1] && P[k] >= P[k + 1] && P[k] > m * 0.003) {
        const [p, q, s] = [P[k - 1], P[k], P[k + 1]].map((y) => Math.log(y + 1e-12)),
          f = ((k + (p - s) / (2 * (p - 2 * q + s) || 1)) * rate) / n,
          turn = 24 * Math.PI * Math.log2(f / 440),
          w = P[k] ** 0.25;
        a += w * Math.cos(turn);
        b += w * Math.sin(turn);
        all += w;
      }
    if (i % 8 === 0) await rest();
  }
  return Math.hypot(a, b) > 0.15 * all ? Math.atan2(b, a) / (2 * Math.PI) : 0; // in semitones
}

// The shape of a pure tone in such a spectrum, d places away from its own
const lobe = (d) => {
  d = Math.abs(d);
  return d < 1e-4 ? 1 : Math.abs(d - 1) < 1e-4 ? 0.5 : Math.sin(Math.PI * d) / (Math.PI * d * (1 - d * d));
};

function createEar(sounds, fs, tune) {
  // 186, 93 and 46 milliseconds
  const parts = [
    [4, 1024],
    [1, 2048],
    [1, 1024],
  ].map(([step, n]) => ({ step, n, fft: createFFT(n), x: sounds[step] }));
  const f = Float64Array.from({ length: BINS }, (_, j) => 440 * 2 ** ((LOW - 1 + j / SUB - 69 + tune) / 12)),
    which = f.map((q) => (q < 200 ? 0 : q < 2000 ? 1 : 2));
  const first = new Uint16Array(BINS),
    at = new Uint32Array(BINS + 1),
    noise = new Float32Array(BINS),
    weights = [];
  for (let j = 0; j < BINS; j++) {
    const { step, n } = parts[which[j]],
      c = (f[j] * n * step) / fs,
      wide = Math.max(1, c * 0.028),
      a = Math.ceil(c - wide + 1e-9),
      b = Math.min(n / 2, Math.floor(c + wide - 1e-9));
    let norm = 1e-9,
      all = 0;
    for (let k = a; k <= b; k++) {
      norm += bell((k - c) / wide) * lobe(k - c) ** 2;
      all += bell((k - c) / wide);
    }
    for (let k = a; k <= b; k++) weights.push(bell((k - c) / wide) / norm / (n / 4) ** 2);
    first[j] = a;
    at[j + 1] = weights.length;
    noise[j] = Math.sqrt(all / norm / n);
  }
  const w = Float64Array.from(weights);
  return {
    // how many places a pure tone covers to each side
    noise,
    blur: f.map((q, j) => 12 * SUB * Math.log2(1 + (2.2 * fs) / parts[which[j]].step / parts[which[j]].n / q)),
    // how loud place j hears a pure tone p semitones above the lowest place
    hears(j, p) {
      const { step, n } = parts[which[j]],
        c = (f[0] * 2 ** (p / 12) * n * step) / fs;
      let s = 0;
      for (let k = at[j]; k < at[j + 1]; k++) s += w[k] * (n / 4) ** 2 * lobe(first[j] + k - at[j] - c) ** 2;
      return Math.sqrt(s);
    },
    // side -1: the windows end at that second, 0: they lie around it, 1: they begin there
    look(second, side, out = new Float32Array(BINS)) {
      const P = parts.map(({ step, n, fft, x }) =>
        fft(x, clamp(Math.round(((second + PAD) * fs) / step + ((side - 1) * n) / 2), 0, x.length - n)),
      );
      for (let j = 0; j < BINS; j++) {
        const p = P[which[j]],
          o = first[j] - at[j];
        let s = 0;
        for (let k = at[j]; k < at[j + 1]; k++) s += w[k] * p[o + k];
        out[j] = Math.sqrt(s);
      }
      return out;
    },
  };
}

// ---- 2. Tones ----

// What every pitch looks like to this ear, in three colours of sound: dark, middle, bright. Behind them broad bumps
// for noise.
const SHAPES = [
  (h) => Math.exp(-1.5 * (h - 1)),
  (h) => h ** -1.1 * Math.exp(-0.05 * h),
  (h) => (h === 1 ? 0.55 : h < 5 ? 1 : (5 / h) * 0.9 ** (h - 5)),
];

async function createTones(ear, rest) {
  const start = [0],
    idx = [],
    val = [],
    col = new Float64Array(BINS);
  const push = () => {
    const s = sum(col);
    for (let j = 0; j < BINS; j++)
      if (col[j] > 3e-4 * s) {
        idx.push(j);
        val.push(col[j] / s);
      }
    start.push(idx.length);
  };
  for (let p = 1; p <= PITCHES; p++) {
    const heard = [];
    for (let h = 1; h <= HARMONICS; h++) {
      const q = p + 12 * Math.log2(h * Math.sqrt(1 + 1e-4 * h * h)),
        c = Math.round(q * SUB),
        w = Math.min(14, 2 + Math.ceil(ear.blur[Math.min(c, BINS - 1)]));
      for (let j = Math.max(0, c - w); j < Math.min(BINS, c + w + 1); j++) {
        const y = ear.hears(j, q);
        if (y > 0.03) heard.push([h, j, y]);
      }
    }
    for (const f of SHAPES) {
      col.fill(0);
      for (const [h, j, y] of heard) col[j] += f(h) * y;
      push();
    }
    await rest();
  }
  for (let b = 0; b < BUMPS; b++) {
    for (let j = 0; j < BINS; j++) col[j] = bell((j * (BUMPS - 1)) / (BINS - 1) - b) * ear.noise[j];
    push();
  }
  return { start: Uint32Array.from(start), idx: Uint16Array.from(idx), val: Float32Array.from(val) };
}

// Explains the spectrum v as a sum of tones. h: how strong every tone is, first guess and result. more: ready-made
// parts that may only become softer.
const guess = new Float32Array(BINS),
  ratio = new Float32Array(BINS);

function split(v, { start, idx, val }, h, steps, more = []) {
  const total = sum(v),
    little = total * 1e-6 + 1e-12,
    live = [],
    peak = Math.max(...v),
    any = (j, share) => Math.max(v[j - 1], v[j], v[j + 1] ?? 0) > share * peak;
  // a tone needs its own fundamental, or at least the octave above it
  for (let c = 0; c < TONES; c++) {
    const j = (((c / COLOURS) | 0) + 1) * SUB;
    if (h[c] > 0 && (c >= PITCHES * COLOURS || any(j, 0.004) || any(j + 12 * SUB, 0.02))) live.push(c);
    else h[c] = 0;
  }
  for (let s = 0; s < steps; s++) {
    guess.fill(little);
    let top = 0;
    for (const c of live) {
      const a = h[c];
      for (let k = start[c], e = start[c + 1]; k < e; k++) guess[idx[k]] += a * val[k];
    }
    for (const o of more) for (let j = o.from; j < o.to; j++) guess[j] += o.a * o.v[j];
    for (let j = 0; j < BINS; j++) ratio[j] = v[j] / guess[j];
    for (const c of live) {
      let g = 0;
      for (let k = start[c], e = start[c + 1]; k < e; k++) g += val[k] * ratio[idx[k]];
      h[c] *= g / 1.02;
      if (h[c] > top) top = h[c];
    }
    for (const o of more) {
      let g = 0;
      for (let j = o.from; j < o.to; j++) g += o.v[j] * ratio[j];
      o.a = Math.min(1, (o.a * g) / o.all);
    }
    // forget what does not matter
    if (s === 3 || s === 8) {
      let n = 0;
      for (const c of live)
        if (h[c] > top * (s === 3 ? 1e-3 : 4e-3)) live[n++] = c;
        else h[c] = 0;
      live.length = n;
    }
  }
  return total;
}

const byPitch = (h) => {
  const p = new Float32Array(PITCHES);
  for (let c = 0; c < PITCHES * COLOURS; c++) p[(c / COLOURS) | 0] += h[c];
  return p;
};

// ---- 3. Onsets ----

// How much louder every band becomes within 23 milliseconds: four curves for all, low, middle and high bands. A tone
// that only slides a little does not count.
const ZONES = [
  [0, 12000],
  [40, 400],
  [400, 3500],
  [5000, 12000],
];

async function rises(x, fs, length, rest) {
  const n = 1024,
    step = 256,
    fft = createFFT(n),
    frames = Math.ceil((length * fs) / step) + 1,
    edges = [1];
  for (let k = 2; k < n / 2; k = Math.max(k + 1, Math.round(k * 2 ** (1 / 24)))) edges.push(k);
  const B = edges.length - 1,
    zone = ZONES.map(([a, b]) => edges.map((k, i) => i < B && (k * fs) / n >= a && (k * fs) / n < b)),
    size = zone.map((z) => z.filter(Boolean).length || 1),
    curves = ZONES.map(() => new Float32Array(frames)),
    bands = [];
  for (let i = 0; i < frames; i++) {
    const P = fft(x, clamp(Math.round(PAD * fs + i * step - n / 2), 0, x.length - n)),
      l = new Float32Array(B),
      q = bands[i - 2];
    for (let b = 0; b < B; b++) {
      let s = 0;
      for (let k = edges[b]; k < edges[b + 1]; k++) s += P[k];
      l[b] = Math.log(1 + (240 * Math.sqrt(s)) / n);
      if (!q) continue;
      const d = l[b] - Math.max(q[b], b ? q[b - 1] : 0, b < B - 1 ? q[b + 1] : 0);
      if (d > 0) for (let z = 0; z < 4; z++) if (zone[z][b]) curves[z][i] += d / size[z];
    }
    bands.push(l);
    if (i % 8 === 0) await rest();
  }
  return { curves, bands, edges, B, hop: step / fs, bin: fs / n, frames };
}

function peaks(o, hop, delta, floor) {
  const list = [],
    top = rank(o, 0.97) || 1,
    N = o.length;
  for (let i = 1; i < N - 1; i++) {
    const b = o[i];
    if (b < o[i - 1] || b <= o[i + 1] || b < floor + 0.06 * top) continue;
    let m = 0,
      s = 0,
      c = 0;
    for (let j = Math.max(0, i - 10); j <= Math.min(N - 1, i + 10); j++) {
      if (Math.abs(j - i) < 4) m = Math.max(m, o[j]);
      s += o[j];
      c++;
    }
    if (b >= m && b >= (s / c) * 1.25 + delta * top)
      list.push({
        t: Math.max(
          0,
          (i - 1 + clamp((o[i - 1] - o[i + 1]) / (2 * (o[i - 1] - 2 * b + o[i + 1]) || 1), -0.5, 0.5)) * hop,
        ),
        w: b / top,
      });
  }
  return list;
}

function onsets({ curves, hop }) {
  const list = [];
  curves.forEach((o, z) => {
    for (const { t, w } of peaks(o, hop, z ? 0.03 : 0.01, z ? 0.02 : 0.004)) {
      let q = list.find((x) => Math.abs(x.t - t) < 0.045);
      if (!q) list.push((q = { t, z: [0, 0, 0, 0] }));
      q.z[z] = w;
    }
  });
  // what sounds already when the part begins
  if (!list.some((o) => o.t < 0.06)) list.push({ t: 0, z: [0, 0, 0, 0] });
  return list.sort((a, b) => a.t - b.t);
}

// Through the whole part once, from the beginning to the end
export async function listen(samples, rate, { rest = async () => {}, onProgress, lap = () => {} } = {}) {
  const step = Math.max(1, Math.round(rate / 22050)),
    fs = rate / step,
    pad = Math.ceil((PAD * fs) / 4) * 4,
    length = samples.length / rate,
    x = await lower(samples, step, pad, rest),
    n = Math.round(0.05 * fs),
    loud = [];
  // loudness: a loud moment of this part counts as 1
  let hum = 0;
  await pieces(pad, x.length - pad, rest, (a, b) => {
    for (let i = a; i < b; i++) {
      hum += 0.004 * (x[i] - hum);
      x[i] -= hum;
    }
  });
  for (let i = pad; i + n <= x.length - pad; i += n) {
    let e = 0;
    for (let j = i; j < i + n; j++) e += x[j] * x[j];
    loud.push(Math.sqrt(e / n));
    await rest();
  }
  const level = Math.max(rank(loud, 0.9), rank(loud, 1) / 4),
    silent = !(level > 3e-5);
  if (!silent)
    await pieces(0, x.length, rest, (a, b) => {
      for (let i = a; i < b; i++) x[i] /= level;
    });
  const sounds = { 1: x, 4: await lower(x.subarray(pad, x.length - pad), 4, pad / 4, rest) };
  lap('lower');
  const rise = await rises(x, fs, length, rest),
    on = silent ? [] : onsets(rise);
  lap('rises');
  const ear = createEar(sounds, fs, await tuning(sounds[4], fs / 4, length, rest)),
    tones = await createTones(ear, rest);
  lap('tones');
  const hop = 1024 / fs,
    frames = Math.max(1, Math.ceil(length / hop)),
    roll = [],
    h = new Float32Array(TONES),
    v = new Float32Array(BINS),
    wide = (BINS - 1) / (BANDS - 1);
  for (let i = 0, k = 0; i < frames; i++) {
    // the whole sound, every 46 milliseconds
    ear.look(i * hop, 0, v);
    const some = sum(v) * 2e-3;
    for (let c = 0; c < TONES; c++) h[c] = 0.6 * h[c] + some;
    if (!silent) split(v, tones, h, 10);
    else h.fill(0);
    const p = byPitch(h);
    roll.push(p);
    lap('roll');
    // and at every onset what is new: the sound before is cut into bands that may fade, the rest must be new tones
    for (; k < on.length && on[k].t < (i + 1) * hop; k++) {
      const o = on[k],
        a = (o.a = ear.look(o.t + 0.004, 1)),
        b = (o.b = ear.look(o.t - 0.004, -1)),
        more = [];
      for (let q = 0; q < BANDS; q++) {
        const from = Math.max(0, Math.ceil((q - 1) * wide)),
          to = Math.min(BINS, Math.ceil((q + 1) * wide)),
          u = new Float32Array(BINS);
        let all = 1e-9;
        for (let j = from; j < to; j++) all += u[j] = b[j] * bell(j / wide - q);
        more.push({ v: u, all, a: 0.8, from, to });
      }
      const g = new Float32Array(TONES).fill(sum(a) / 500);
      o.total = split(a, tones, g, 24, more) + 1e-6;
      o.p = byPitch(g);
      o.noise = g.slice(PITCHES * COLOURS);
      o.top = Math.max(...o.p, 1e-6);
      o.kept = more.map((m) => m.a);
      await rest();
    }
    lap('news');
    if (onProgress) {
      const m = Math.max(...p, 0.5),
        l = [];
      for (let q = 0; q < PITCHES; q++)
        if (p[q] > 0.12 * m && p[q] >= (p[q - 1] ?? 0) && p[q] >= (p[q + 1] ?? 0)) l.push([q + LOW, clamp(p[q] / 4)]);
      onProgress({
        done: (i + 1) / frames,
        t: Math.min(length, i * hop),
        pitches: l.sort((a, b) => b[1] - a[1]).slice(0, 6),
        loud: silent ? 0 : clamp((loud[Math.min(loud.length - 1, Math.floor((i * hop) / 0.05))] ?? 0) / level / 1.3),
      });
    }
    await rest();
  }
  return { length, rise, on, roll, hop, silent };
}

// ---- 4. The judge ----

const near = (v, j) => {
    j = Math.round(j);
    return j < 1 || j >= BINS - 1 ? 0 : Math.max(v[j - 1], v[j], v[j + 1]);
  },
  OVER = [0, 12, 19.02, 24, 27.86, 31.02].map((s) => s * SUB);

// Everything that could be a new note, and what speaks for and against it (x)
export async function candidates({ on, roll, hop, rise: F }, rest = async () => {}) {
  const usual =
      rank(
        on.map((o) => o.top),
        0.7,
      ) || 1,
    list = [],
    frame = (t) => roll[clamp(Math.round(t / hop), 0, roll.length - 1)];
  // rich sounds leave ghosts an octave, a twelfth and two octaves above every note: how strong are they usually in
  // this recording?
  const ghost = [12, 19, 24].map((d) => {
    const l = [];
    for (const o of on)
      for (let i = 0; i < PITCHES - d; i++)
        if (o.p[i] > 0.5 * o.top && o.p[i] > 0.3 * usual) l.push(ln(o.p[i + d] / o.p[i]));
    return l.length ? rank(l, 0.5) : -4;
  });
  const all = Array(12).fill(1e-6);
  for (const p of roll) for (let i = 0; i < PITCHES; i++) all[(i + LOW) % 12] += p[i];
  const home = all.map((y) => ln(y / Math.max(...all)));
  const bands = Array.from({ length: PITCHES }, (_, i) =>
    OVER.map((q) => {
      const f = (440 * 2 ** ((LOW + i + q / SUB - 69) / 12)) / F.bin;
      return F.edges.findIndex((_, b) => F.edges[b + 1] > f);
    }),
  );
  for (const [k, o] of on.entries()) {
    const next = on[k + 1],
      last = on[k - 1],
      now = frame(o.t + 0.1),
      past = frame(o.t - 0.08),
      later = frame(o.t + 0.2),
      most = Math.max(...now, 1e-6),
      many = o.p.filter((y) => y > 0.3 * o.top).length,
      hiss = sum(o.noise),
      i0 = clamp(Math.round(o.t / F.hop) + 1, 3, Math.max(3, F.frames - 3)),
      A = F.bands[Math.min(F.frames - 1, i0 + 2)],
      B = F.bands[Math.min(F.frames - 1, i0 - 3)];
    for (let i = 0; i < PITCHES; i++) {
      const y = o.p[i],
        fresh = y > 0.04 * o.top && y > 0.25 && y > (o.p[i - 1] ?? 0) && y >= (o.p[i + 1] ?? 0),
        rings =
          now[i] > 0.15 * most &&
          now[i] > 0.3 &&
          now[i] > (now[i - 1] ?? 0) &&
          now[i] >= (now[i + 1] ?? 0) &&
          o.z[0] > 0.08;
      if (!fresh && !rings) continue;
      const j = (i + 1) * SUB,
        rel = (d, p = o.p) => clamp(ln((p[i + d] ?? 0) / (y + 0.02)), -4, 3),
        after = OVER.slice(0, 4).map((q) => near(o.a, j + q)),
        before = OVER.slice(0, 4).map((q) => near(o.b, j + q));
      let quick = 0,
        best = 0;
      for (const b of bands[i])
        if (b > 0) {
          const d = Math.max(A[b], A[b + 1] ?? 0, A[b - 1]) - Math.max(B[b], B[b + 1] ?? 0, B[b - 1]);
          quick += d / 6;
          best = Math.max(best, d);
        }
      list.push({
        k,
        t: o.t,
        p: i + LOW,
        y,
        x: [
          ln(y),
          ln(y / o.top),
          ln(y / usual),
          ln(o.z[0]),
          rel(-12),
          rel(12),
          rel(-19),
          rel(19),
          rel(-24),
          rel(24),
          rel(-7),
          Math.max(rel(-1), rel(1)),
          Math.max(rel(-2), rel(2)),
          ...after.map((u, q) => ln((u + 0.01) / (before[q] + 0.01))),
          ...after.map((u) => ln((u / o.total) * 20)),
          next ? rel(0, next.p) : -4,
          next ? Math.min(0.6, next.t - o.t) * 4 : 2.4,
          last ? rel(0, last.p) : -4,
          last ? Math.min(0.6, o.t - last.t) * 4 : 2.4,
          quick,
          best,
          ln(now[i] / most),
          ln(past[i] / most),
          ln(hiss / o.total),
          (LOW + i - 60) / 12,
          many / 4,
          ln(after[0] / (after[1] + 1e-3)),
          ln(most),
          ...[0, 1, 2].map((q) =>
            ln((after[q] + 0.003) / (0.5 * (near(o.a, j + OVER[q] - 3.5) + near(o.a, j + OVER[q] + 3.5)) + 0.003)),
          ),
          ln((later[i] + 0.02) / (now[i] + 0.02)),
          ...[12, 19, 24].map((d, q) => clamp(-rel(-d) - ghost[q], -4, 4)),
          ...[12, 19].map((d) => clamp(ln(((now[i - d] ?? 0) + 0.02) / (now[i] + 0.02)), -4, 4)),
          home[(LOW + i) % 12],
          ...[1, 2].map((d) => ln((now[i] + 0.02) / (Math.max(now[i - d] ?? 0, now[i + d] ?? 0) + 0.02))),
          o.kept[Math.min(BANDS - 1, Math.round((j * (BANDS - 1)) / (BINS - 1)))],
          ln(o.z[1]),
          ln(o.z[2]),
        ],
      });
    }
    await rest();
  }
  return list;
}

// What every onset sounds like as a blow on a drum: which bands jump up, how fast they die, how much of it is noise
export function blows({ on, rise: F }) {
  const usual =
      rank(
        on.map((o) => o.total),
        0.7,
      ) || 1,
    zones = [
      [20, 130],
      [130, 400],
      [400, 2500],
      [2500, 6500],
      [6500, 12000],
    ].map(([lo, hi]) => {
      const l = [];
      for (let b = 0; b < F.B; b++) if (F.edges[b] * F.bin >= lo && F.edges[b] * F.bin < hi) l.push(b);
      return l;
    });
  const level = (i, z) => {
    const l = F.bands[clamp(i, 0, F.frames - 1)];
    let s = 0;
    for (const b of zones[z]) s += l[b];
    return s / (zones[z].length || 1);
  };
  return on.map((o, k) => {
    const i = Math.round(o.t / F.hop),
      next = on[k + 1],
      x = o.z.map((z) => ln(z));
    zones.forEach((_, z) => {
      const a = Math.max(level(i + 1, z), level(i + 2, z));
      x.push(a - level(i - 3, z), a, level(i + 6, z) - a, level(i + 11, z) - a);
    });
    return [
      ...x,
      ...Array.from(o.noise, (y) => ln((y / o.total) * 10)),
      ln(sum(o.p.subarray(0, 20)) / o.total),
      ln(sum(o.noise) / o.total),
      ln(o.total / usual),
      next ? Math.min(0.4, next.t - o.t) * 5 : 2,
    ];
  });
}

// the two nets, one byte for every number
const KNOWS = {
  notes: {
    d: 49,
    hidden: 28,
    outs: 1,
    scale: 4.4,
    text: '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',
  },
  blows: {
    d: 37,
    hidden: 12,
    outs: 3,
    scale: 6.4,
    text: 's7OsoxZD7eoZRerpEzPw7xMs8O8SJfDvipCJhYKFi5ORpZbqKVZXWlwlMhwgIykdIBoeFBcdIRUaHSEVGjpCRDUzOD9FQ0U0ISAK9wsn2ufk6Rn9GwkfGRH58OD1EjUH5w3z4CDw8Onp7/MF5Onj5+vs7vr07CMLHR7k6O345vccEf7v9vMU5u0Y+e32+gfyFe8L9O/IIekjHOUm8hTx6xb6GhnvEyofFfDu4Rr3/fEME+XrHOEgGOPsD8gbERvuDRcUDObs6hgh/RsKB+7vDevpGuLyIfL9Eg8O+fkX5RgIxBkQGO4SKggZ8hYX6QoWD+nvGxvi8xUo4RDy6BwX9xQXFA3qwhTP6/j07wbsGBP37hQQGw8Y8AkdGvjG2DAp6+TzExft7fQb7hwcFdsbGfIOGhP5GhgRBhkU7w/00OYQDRkk+hr7GAbt7+zp7iMC9vkO1PsRFdoL3Oj9+PQW/Rjt3xPvJOTw1jA2Gwzt9Bkk6eTx6vzs9gw3/hoUECQoCAPw7OIH7BLrCxP83Rrv6wvpDysRFBQZCeTf9w8dIcfu9uHu7grnFgwYCOzcEB8JHh4S5xLmGOoJ8fQP8Q0aKxMFEyD5vhEdCvP2Gwjo8hfh8O/uFw7+Den++QjzA/UnEvAOAwoV+PLlG+rC4+X87+Ql9e4JHwbrGibq79f6FvLkJhQJDhrpDBPyDx0ZJSTaJDXaPyE44tg0zEQlUdfjLTVFMkLX7tkMRCPg3zgX6TAyyj/H0uQXQN0=',
  },
};

function unpack({ d, hidden, outs, scale, text }) {
  const w = Float32Array.from(atob(text), (c) => {
      const v = ((c.charCodeAt(0) ^ 128) - 128) / 127;
      return v * Math.abs(v) * scale;
    }),
    a = new Float32Array(hidden),
    W = w.subarray(2 * d);
  return (x) => {
    for (let h = 0, k = 0; h < hidden; h++) {
      let v = 0;
      for (let j = 0; j < d; j++) v += W[k++] * clamp((x[j] - w[j]) / w[d + j], -3, 3);
      a[h] = Math.tanh(v + W[k++]);
    }
    return Array.from({ length: outs }, (_, o) => {
      let k = (d + 1) * hidden + o * (hidden + 1),
        v = 0;
      for (let h = 0; h < hidden; h++) v += W[k++] * a[h];
      return 1 / (1 + Math.exp(-v - W[k]));
    });
  };
}

// ---- 5. Rhythm ----

const SLOW = 58,
  FAST = 184;

// Which periods come back again and again? The events are heard through windows of 9 seconds, so the tempo may move a
// little.
async function tempos(events, length, rest) {
  const N = 620,
    df = 0.02,
    spans = [];
  for (let c = Math.min(4, length / 2); ; c += 3) {
    spans.push({ c, re: new Float64Array(N), im: new Float64Array(N) });
    if (c + 4 >= length) break;
  }
  let all = 1e-9;
  for (const { t, w } of events) {
    const mine = spans.map((s) => ({ ...s, w: w * bell((t - s.c) / 4.5) })).filter((s) => s.w > 0),
      a = 2 * Math.PI * df * t,
      dx = Math.cos(a),
      dy = Math.sin(a);
    let x = Math.cos(20 * a),
      y = Math.sin(20 * a);
    for (const s of mine) all += s.w;
    for (let i = 0; i < N; i++) {
      for (const s of mine) {
        s.re[i] += s.w * x;
        s.im[i] += s.w * y;
      }
      const z = x * dx - y * dy;
      y = x * dy + y * dx;
      x = z;
    }
    await rest();
  }
  const F = Float64Array.from(
      { length: N },
      (_, i) => spans.reduce((a, s) => a + Math.hypot(s.re[i], s.im[i]), 0) / all,
    ),
    at = (f) => {
      const x = clamp(f / df - 20, 0, N - 1.001),
        i = x | 0;
      return F[i] + (F[i + 1] - F[i]) * (x - i);
    },
    list = [];
  for (let bpm = SLOW; bpm <= FAST; bpm *= 1.004) {
    const f = bpm / 60;
    list.push({ T: 1 / f, s: at(f) + 0.7 * at(2 * f) + 0.6 * Math.max(at(4 * f), at(3 * f)) + 0.3 * at(f / 2) });
  }
  const best = list
      .filter((x, i) => x.s >= (list[i - 1]?.s ?? 0) && x.s >= (list[i + 1]?.s ?? 0))
      .sort((a, b) => b.s - a.s)
      .slice(0, 7)
      .map((x) => x.T),
    out = [];
  for (const T of [...best, ...best.map((T) => 2 * T), ...best.map((T) => T / 2)])
    if (60 / T >= SLOW && 60 / T <= FAST && !out.some((x) => Math.abs(x / T - 1) < 0.02)) out.push(T);
  return out;
}

// Follows the beat: the chain of moments that lie about T apart and meet the strongest events
function follow(events, T, length) {
  const hop = 0.01,
    N = Math.ceil((length + 0.5) / hop),
    o = new Float32Array(N),
    best = new Float32Array(N),
    from = new Int32Array(N).fill(-1),
    a = Math.floor((0.8 * T) / hop),
    b = Math.ceil((1.25 * T) / hop),
    stiff = (60 * sum(events.map((e) => e.w))) / events.length;
  for (const e of events) {
    const c = e.t / hop;
    for (let i = Math.max(0, Math.ceil(c - 6)); i <= Math.min(N - 1, c + 6); i++)
      o[i] += (e.w + (e.bass || e.kick ? 0.5 : 0)) * Math.exp(-(((i - c) / 2.2) ** 2));
  }
  const price = [];
  for (let d = a; d <= b; d++) price.push(stiff * Math.log((d * hop) / T) ** 2);
  for (let i = 0; i < N; i++) {
    let m = 0,
      k = -1;
    for (let d = a; d <= b && d <= i; d++) {
      const s = best[i - d] - price[d - a];
      if (s > m) {
        m = s;
        k = i - d;
      }
    }
    best[i] = m + Math.min(1.5, o[i]);
    from[i] = k;
  }
  let i = N - 1;
  for (let j = Math.max(0, N - 1 - b); j < N; j++) if (best[j] > best[i]) i = j;
  const beats = [];
  for (; i >= 0; i = from[i]) beats.push(i * hop);
  return beats.reverse();
}

// The straight line t = a + b * beat through weighted points
function line(points) {
  let w = 1e-12,
    x = 0,
    y = 0,
    xx = 0,
    xy = 0;
  for (const [t, g, c] of points) {
    w += c;
    x += c * g;
    y += c * t;
  }
  x /= w;
  y /= w;
  for (const [t, g, c] of points) {
    xx += c * (g - x) ** 2;
    xy += c * (g - x) * (t - y);
  }
  const b = xx > 1e-9 ? xy / xx : 0;
  return { a: y - b * x, b };
}

// From seconds to beats and back: a straight line if the tempo is steady, else a line that bends slowly
function mapOf(events, beats, T) {
  const n = beats.length,
    points = [],
    rough = (t) => {
      let i = 0;
      while (i < n - 2 && beats[i + 1] < t) i++;
      return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
    };
  for (const e of events) {
    const x = rough(e.t),
      g = Math.round(x * 4) / 4;
    if (Math.abs(x - g) < 0.1) points.push([e.t, g, e.w * (g % 1 === 0 ? 1 : g % 0.5 === 0 ? 0.6 : 0.25)]);
  }
  const l = points.length > 3 ? line(points) : { a: beats[0], b: T };
  if (!(Math.abs(l.b / T - 1) < 0.15)) {
    l.a = beats[0];
    l.b = T;
  }
  let s = 0,
    all = 1e-9;
  for (const [t, g, w] of points) {
    s += w * Math.min(0.1, Math.abs(l.a + l.b * g - t)) ** 2;
    all += w;
  }
  const off = Math.sqrt(s / all);
  if (off < 0.022 || n < 6) return { beat: (t) => (t - l.a) / l.b, second: (x) => l.a + x * l.b, T: l.b, off };
  const L = beats.map((_, i) => {
    const m = line(points.map(([t, g, w]) => [t, g, w * Math.exp(-(((g - i) / 3) ** 2)) + 1e-9]));
    return m.b > 0.5 * T && m.b < 2 * T ? m : l;
  });
  const second = (x) => {
    const i = clamp(Math.floor(x), 0, n - 2),
      f = clamp(x - i);
    return (L[i].a + L[i].b * x) * (1 - f) + (L[i + 1].a + L[i + 1].b * x) * f;
  };
  return {
    beat: (t) => {
      let a = -8,
        b = n + 8;
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2;
        if (second(m) < t) a = m;
        else b = m;
      }
      return (a + b) / 2;
    },
    second,
    T: l.b,
    off,
  };
}

// How often something happens at a place in the bar. 0 first beat, 1 third of four, 2 other beats, 3 half beats, 4
// quarters of a beat, 5 and 6 second and third part of a beat in three.
// first number: how much it counts
const USUAL = {
  any: [1, 0.95, 0.84, 0.8, 0.45, 0.13, 0.16, 0.42],
  bass: [0.7, 0.85, 0.45, 0.3, 0.12, 0.04, 0.03, 0.1],
  kick: [0.7, 0.9, 0.55, 0.3, 0.22, 0.07, 0.03, 0.12],
  snare: [0.8, 0.05, 0.1, 0.8, 0.06, 0.05, 0.03, 0.06],
  turn: [1, 0.75, 0.3, 0.12],
  loud: [0.5, 0.6, 0.45, 0.4, 0.2, 0.06, 0.05, 0.15],
};
const logGamma = (x) => {
  let s = 0;
  while (x < 7) s -= Math.log(x++);
  return s + (x - 0.5) * Math.log(x) - x + 0.9189385 + 1 / (12 * x) - 1 / (360 * x ** 3);
};
// How likely is it that k of n places are taken, when a share p was expected? The more places, the more they count
// themselves (beta-binomial).
const taken = (k, n, p, firm) => {
  const a = p * firm,
    b = (1 - p) * firm;
  return logGamma(k + a) + logGamma(n - k + b) - logGamma(n + firm) - logGamma(a) - logGamma(b) + logGamma(firm);
};

// All ways to read the events with this beat: 4 or 3 places in a beat, 4 or 3 beats in a bar, and which beat is the
// first
async function read(events, map, length, turn, rest) {
  const out = [],
    mean = sum(events.map((e) => e.w)) / events.length,
    kinds = Object.keys(USUAL).filter((k) =>
      k === 'any' || k === 'turn' || k === 'loud' ? true : events.some((e) => e[k]),
    );
  for (const g of [4, 3]) {
    const lo = Math.ceil(map.beat(0) * g - 0.35),
      n = Math.floor(map.beat(length - 0.06) * g) - lo + 1;
    if (!(n >= g && n < 900)) continue;
    const has = Object.fromEntries(kinds.map((k) => [k, new Float32Array(n)]));
    let fit = 0;
    for (const e of events) {
      const x = map.beat(e.t) * g,
        q = Math.round(x),
        i = q - lo;
      if (i < 0 || i >= n) continue;
      fit +=
        (0.3 + 0.7 * Math.min(1, e.w / mean)) * (3.1 - Math.min(5.2, ((((x - q) / g) * map.T) / 0.0255) ** 2)) -
        2 * has.any[i];
      has.any[i] = 1;
      for (const k of kinds) if (e[k]) has[k][i] = 1;
      if (e.w > mean * 1.15) has.loud[i] = 1;
    }
    for (let i = 0; i < n; i++) if ((i + lo) % g === 0) has.turn[i] = turn(map.second((i + lo) / g), map.T);
    for (const m of [4, 3]) {
      const size = m * g,
        count = new Float32Array(size),
        many = Object.fromEntries(kinds.map((k) => [k, new Float32Array(size)]));
      for (let i = 0; i < n; i++) {
        const c = (((i + lo) % size) + size) % size;
        count[c]++;
        for (const k of kinds) many[k][c] += has[k][i];
      }
      for (let d = 0; d < m; d++) {
        const level = Array.from({ length: size }, (_, c) => {
          const r = c % g,
            b = ((c - r) / g - d + m) % m;
          return r ? (g === 3 ? 4 + r : r === 2 ? 3 : 4) : b === 0 ? 0 : m === 4 && b === 2 ? 1 : 2;
        });
        let s = fit - (m === 3 ? 6 : 0) - (g === 3 ? 2 : 0);
        for (const k of kinds) {
          const [weight, ...p] = USUAL[k],
            K = new Float32Array(7),
            N = new Float32Array(7),
            own = new Float32Array(7);
          for (let c = 0; c < size; c++) {
            K[level[c]] += many[k][c];
            N[level[c]] += count[c];
          }
          // every place of the bar may also have a habit of its own, if that explains the events better
          for (let c = 0; c < size; c++)
            if (count[c]) {
              const l = level[c],
                q = clamp((K[l] + 0.5) / (N[l] + 1), 0.02, 0.98),
                y = many[k][c];
              own[l] += taken(y, count[c], q, 3) - y * Math.log(q) - (count[c] - y) * Math.log(1 - q);
            }
          for (let l = 0; l < p.length; l++) if (N[l]) s += weight * (taken(K[l], N[l], p[l], 5) + Math.max(0, own[l]));
        }
        out.push({ g, m, d, s });
      }
      await rest();
    }
  }
  return out.sort((a, b) => b.s - a.s);
}

export async function rhythm(events, length, turn, rest = async () => {}) {
  const out = [];
  if (events.length < 4) return out;
  for (const T of await tempos(events, length, rest)) {
    const beats = follow(events, T, length);
    await rest();
    if (beats.length < 2) continue;
    const map = mapOf(events, beats, T),
      bpm = 60 / map.T;
    if (!(bpm > 54 && bpm < 190)) continue;
    for (const shift of [0, 0.5]) {
      const m = shift ? { ...map, beat: (t) => map.beat(t) + shift, second: (x) => map.second(x - shift) } : map;
      for (const r of (await read(events, m, length, turn, rest)).slice(0, 8)) {
        const first = m.second(Math.ceil((m.beat(-0.12) - r.d) / r.m) * r.m + r.d);
        out.push({
          ...r,
          map: m,
          bpm,
          first,
          s: r.s - 6 * Math.log2(bpm / 112) ** 2 - (bpm < 70 ? 3 : bpm > 160 ? 5 : 0) + (first < 0.15 ? 3 : 0),
        });
      }
    }
    await rest();
  }
  return out.sort((a, b) => b.s - a.s);
}

// ---- 6. Writing it down ----

// The profiles of Krumhansl, as Temperley improved them: how much every tone is used in a key, counted from the tonic
const MAJOR = [0.748, 0.06, 0.488, 0.082, 0.67, 0.46, 0.096, 0.715, 0.104, 0.366, 0.057, 0.4],
  MINOR = [0.712, 0.084, 0.474, 0.618, 0.049, 0.46, 0.105, 0.747, 0.404, 0.067, 0.133, 0.33];

// ground: the lowest tone at the very beginning. Most loops begin on the tonic, so it counts extra.
export function keyOf(chroma, ground = -1) {
  const like = (profile, k) => {
    const a = sum(chroma) / 12,
      b = sum(profile) / 12;
    let x = 0,
      y = 1e-9,
      z = 0;
    for (let i = 0; i < 12; i++) {
      const u = chroma[(i + k) % 12] - a,
        v = profile[i] - b;
      x += u * v;
      y += u * u;
      z += v * v;
    }
    return x / Math.sqrt(y * z);
  };
  let best = { s: -2 };
  for (let k = 0; k < 12; k++)
    for (const minor of [false, true]) {
      const s = like(minor ? MINOR : MAJOR, k) + (k === ground ? 0.2 : 0);
      if (s > best.s) best = { s, key: k, minor };
    }
  return best;
}

async function write({ notes, hits, roll, hop, length }, { map, m, g, first, bpm }, title, rest) {
  // the loop: the largest number of whole bars that fits; if not even one bar fits from the first beat on, begin at
  // the first event instead
  const T = map.T,
    bar = m * T;
  let b0 = Math.round(map.beat(first)),
    bars = Math.floor((map.beat(length) - b0 + 0.3) / m);
  if (bars < 1) {
    b0 = Math.max(Math.ceil(map.beat(0) - 0.3), Math.min(b0, Math.floor(map.beat(length) + 0.3 - m)));
    bars = 1;
  }
  const slots = bars * m * g,
    taken = new Map(),
    offset = map.second(b0);
  for (const n of [...notes, ...hits]) {
    const q = Math.round((map.beat(n.t) - b0) * g),
      id = q * 200 + n.p;
    if (q >= 0 && q < slots && !(taken.get(id)?.s >= n.s)) taken.set(id, { ...n, q });
  }
  let list = [...taken.values()].sort((a, b) => a.q - b.q || a.p - b.p);
  const tones = list.filter((n) => n.p >= 0),
    groups = [];
  for (const n of tones) {
    if (groups.at(-1)?.[0].q === n.q) groups.at(-1).push(n);
    else groups.push([n]);
  }
  // how long a tone rings: until it has lost two thirds of its strength, or is struck again
  for (const n of tones) {
    const a = Math.min(roll.length - 1, Math.round((n.t + 0.07) / hop));
    let i = a,
      y = 0;
    for (; i < roll.length; i++) {
      const v = roll[i][n.p - LOW];
      if (i < a + 4) y = Math.max(y, v);
      if (i > a && v < 0.3 * y) break;
    }
    n.end = clamp(Math.round((map.beat(i * hop) - b0) * g), n.q + 1, slots);
  }
  await rest();
  // voices
  const lead = leading(groups, 2 * g),
    lowest = groups.map((x) => x[0]).filter((n) => !lead.has(n) && n.p < 56),
    floor =
      rank(
        lowest.map((n) => n.p),
        0.5,
      ) || 45;
  for (const n of list) n.voice = n.p < 0 ? 3 : lead.has(n) ? 0 : lowest.includes(n) && n.p <= floor + 9 ? 2 : 1;
  // one line each for the melody and the bass: a note ends where the next begins, and small gaps are closed
  for (const v of [0, 2]) {
    const l = list.filter((n) => n.voice === v);
    l.forEach((n, i) => {
      const next = l[i + 1]?.q ?? slots,
        gap = next - n.end;
      n.end = gap <= Math.max(1, 0.35 * (next - n.q)) ? next : n.end;
    });
  }
  // notes of a chord end together
  for (const x of groups) {
    const c = x.filter((n) => n.voice === 1);
    if (c.length > 1) {
      const e = rank(
        c.map((n) => n.end),
        0.5,
      );
      for (const n of c) n.end = e;
    }
  }
  for (const n of tones) {
    const again = tones.find((x) => x.p === n.p && x.q > n.q);
    if (again && again.q < n.end) n.end = again.q;
  }
  await rest();
  // loudness, 1 to 100
  const most =
    rank(
      tones.map((n) => n.y),
      0.95,
    ) || 1;
  for (const n of list) n.v = n.p < 0 ? n.v : Math.round(clamp(100 * Math.sqrt(n.y / most), 25, 100));
  // never more than four tones at once: weak inner notes are left out, long ones end earlier
  const weight = (n) =>
    (n.voice === 0 ? 9 : n.voice === 2 ? 6 : n.voice === 3 ? (n.p > -3 ? 5 : 2.5) : 3) *
    (0.5 + n.v / 100) *
    (0.4 + n.s);
  for (const x of groups) for (const n of [...x].sort((a, b) => weight(b) - weight(a)).slice(AT_ONCE)) n.gone = true;
  for (const x of groups) {
    const q = x[0].q,
      on = tones.filter((n) => !n.gone && n.q <= q && n.end > q).sort((a, b) => b.q - a.q || weight(b) - weight(a));
    for (const n of on.slice(AT_ONCE)) if (n.q < q) n.end = q;
  }
  list = list.filter((n) => !n.gone);
  await rest();
  // not more than 14 notes in a second: what is weakest goes first, at the same place of every bar
  const place = (n) => (n.q % (m * g)) * 200 + n.p,
    worth = new Map();
  for (const n of list) {
    const w = worth.get(place(n)) ?? [];
    w.push(weight(n));
    worth.set(place(n), w);
  }
  const spare = list.length - Math.floor(PER_SECOND * bars * bar);
  if (spare > 0) {
    const value = (n) => {
      const w = worth.get(place(n));
      return 0.5 * weight(n) + (0.5 * sum(w)) / Math.sqrt(w.length * bars);
    };
    for (const n of [...list].sort((a, b) => value(a) - value(b)).slice(0, spare)) n.gone = true;
    list = list.filter((n) => !n.gone);
  }
  const at = (q) => Math.round((q * 100) / g),
    whole = (Math.abs(Math.round(bpm) - bpm) / bpm) * bars * m < 0.13;
  return {
    title,
    by: '',
    bars,
    beat: m,
    bpm: whole ? Math.round(bpm) : Math.round(bpm * 10) / 10,
    rounds: Math.max(1, Math.ceil(20 / (bars * bar) - 0.05)),
    notes: list.map((n) => [
      at(n.q),
      Math.max(1, at(n.p < 0 ? n.q + 1 : n.end) - at(n.q)),
      n.p,
      n.v,
      n.voice === 0 ? 1 : 0,
      n.voice,
    ]),
    offset: Math.round(offset * 1000) / 1000,
    times: list.map((n) => Math.round(n.t * 1000) / 1000),
  };
}

// ---- The whole way ----

// samples: one channel, rate: samples in a second, from and to: the marked part in seconds (at most 21 are used).
// Gives back a score and with it: offset (seconds from the beginning of the part to the first beat), key (0 = C),
// minor, chroma (12 shares), trust (0 to 1),
// times (for every note the second at which it really begins in the part). onProgress and pause: see the calls.
export async function hear(
  samples,
  rate,
  { from = 0, to, title = '', onProgress, pause = () => new Promise((go) => setTimeout(go, 0)) } = {},
) {
  let since = performance.now();
  const rest = async () => {
    if (performance.now() - since > 6) {
      await pause();
      since = performance.now();
    }
  };
  const all = samples.length / rate || 0,
    a = clamp(+from || 0, 0, all),
    b = Math.min(all, a + LONGEST, to > a ? to : all),
    start = Math.round(a * rate),
    part = new Float32Array(Math.round(b * rate) - start);
  await pieces(0, part.length, rest, (a, b) => {
    for (let i = a; i < b; i++) {
      const x = samples[start + i];
      // broken numbers become silence
      part[i] = Math.abs(x) < 1e9 ? x : 0;
    }
  });
  const R = await listen(part, rate, { rest, onProgress }),
    { notes, hits, sure } = await judge(R, rest);
  await rest();
  // the same for the rhythm: what happens at which moment
  const mean = (l) => (l.length ? sum(l) / l.length : 0),
    loudest =
      rank(
        notes.map((n) => n.y),
        0.9,
      ) || 1,
    floor = Math.min(
      55,
      rank(
        notes.map((n) => n.p),
        0.35,
      ),
    ),
    events = [];
  for (const [k, o] of R.on.entries()) {
    const N = notes.filter((n) => n.k === k),
      H = hits.filter((n) => n.k === k);
    if (N.length + H.length)
      events.push({
        t: o.t,
        w: Math.min(
          1,
          sum(N.map((n) => 0.5 * Math.sqrt(Math.min(1, n.y / loudest)))) + sum(H.map((n) => (n.p < -2 ? 0.25 : 0.45))),
        ),
        bass: N.some((n) => n.p <= floor),
        kick: H.some((n) => n.p === -1),
        snare: H.some((n) => n.p === -2),
      });
  }
  if (events.length < 6)
    for (const o of R.on)
      if (o.z[0] > 0.2 && !events.some((e) => e.t === o.t)) events.push({ t: o.t, w: 0.5 * o.z[0] });
  events.sort((x, y) => x.t - y.t);
  // how much the harmony changes at a moment
  // sums from the beginning; C is 0, because the lowest tone is a C
  const tones = [new Float64Array(12)];
  for (const p of R.roll) {
    const c = tones.at(-1).slice();
    p.forEach((y, i) => {
      c[i % 12] += y;
    });
    tones.push(c);
  }
  const between = (s, e) => {
      const u = tones[clamp(Math.round(s / R.hop), 0, tones.length - 1)],
        v = tones[clamp(Math.round(e / R.hop), 0, tones.length - 1)];
      return u.map((x, i) => v[i] - x);
    },
    turn = (t, T) => {
      const u = between(t - T, t),
        v = between(t, t + T),
        uu = sum(u.map((x) => x * x)),
        vv = sum(v.map((x) => x * x));
      return uu > 1e-6 && vv > 1e-6 ? clamp(1.3 * (1 - sum(u.map((x, i) => x * v[i])) / Math.sqrt(uu * vv))) : 0.4;
    };
  const ways = await rhythm(events, R.length, turn, rest),
    even = { m: 4, g: 4, first: 0, bpm: 100, map: { T: 0.6, beat: (t) => t / 0.6, second: (x) => x * 0.6 } },
    best = ways[0] ?? even;
  let score = await write({ ...R, notes, hits }, best, title, rest);
  // always something to play: the loudest tone at every beat, and in silence a quiet chord
  if (score.notes.length < 4) {
    const way = { ...best, m: 4, g: 4, first: best.map.second(Math.max(0, Math.ceil(best.map.beat(0) - 0.3))) },
      start = Math.round(way.map.beat(way.first));
    for (let k = 0; k < 4; k++) {
      const t = way.map.second(start + k),
        p = R.roll[clamp(Math.round((t + 0.1) / R.hop), 0, R.roll.length - 1)],
        y = Math.max(...p);
      if (![...notes, ...hits].some((n) => Math.abs(n.t - t) < 0.3 * best.map.T))
        notes.push({ t, k: -1, p: y > 0.4 ? LOW + p.indexOf(y) : [48, 60, 64, 67][k], y: y > 0.4 ? y : 0.02, s: 0.1 });
    }
    score = await write({ ...R, notes, hits }, way, title, rest);
  }
  const chroma = Array(12).fill(0),
    pitched = score.notes.filter((n) => n[2] >= 0);
  for (const [, l, p, v] of pitched) chroma[p % 12] += Math.min(l, 100) * v;
  const total = sum(chroma),
    tune = keyOf(chroma, pitched[0]?.[0] < 30 ? pitched[0][2] % 12 : -1);
  const lead = ways.length ? best.s - (ways.find((w) => Math.abs(w.bpm / best.bpm - 1) > 0.04)?.s ?? best.s - 20) : 0;
  return {
    ...score,
    key: tune.key,
    minor: tune.minor,
    chroma: chroma.map((x) => (total ? x / total : 1 / 12)),
    trust: clamp(sure * clamp(events.length / 12) * (0.55 + 0.45 * clamp(lead / 15))),
  };
}

// The nets decide. The same tone cannot begin twice within a moment.
async function judge(R, rest) {
  const net = unpack(KNOWS.notes),
    drum = unpack(KNOWS.blows),
    notes = [],
    hits = [],
    found = await candidates(R, rest);
  for (const c of found) {
    c.s = net(c.x)[0];
    await rest();
  }
  found.sort((a, b) => b.s - a.s);
  // how loud a tone is shortly after its beginning (many sounds need a moment); high tones seem louder than they are
  // strong
  const loud = (t, p) => {
    const at = (s) => R.roll[clamp(Math.round((t + s) / R.hop), 0, R.roll.length - 1)][p - LOW];
    return (
      Math.max(0.02, Math.max(at(0.05), at(0.1), at(0.15), at(0.2)) - 0.25 * at(-0.05)) * 2 ** ((0.41 * (p - 60)) / 12)
    );
  };
  for (const n of found)
    if (n.s > 0.42 && !notes.some((o) => o.p === n.p && Math.abs(o.t - n.t) < 0.09))
      notes.push({ t: n.t, k: n.k, p: n.p, y: loud(n.t, n.p), s: n.s });
  // drums: if not even one kind is heard clearly, this is music without drums
  await rest();
  const beats = blows(R).map((x) => ({ x, s: drum(x) })),
    kinds = [0, 1, 2].map((i) => beats.map((b) => b.s[i]).filter((s) => s > 0.5));
  if (
    kinds.some(
      (l, i) =>
        l.length > 2 && sum(l) / l.length + (i === 2 ? (0.3 * l.length) / beats.length : 0) > [0.87, 0.8, 0.84][i],
    )
  )
    beats.forEach(({ x, s }, k) =>
      s.forEach((s, i) => {
        const t = R.on[k].t;
        if (s > 0.5 && !hits.some((h) => h.p === -1 - i && t - h.t < 0.06))
          hits.push({ t, k, p: -1 - i, s, y: x[5 + 8 * i] });
      }),
    );
  for (const h of hits)
    h.v = Math.round(clamp(100 + 45 * (h.y - Math.max(...hits.filter((o) => o.p === h.p).map((o) => o.y))), 40, 100));
  const doubt = [...notes, ...hits].map((n) => n.s);
  return { notes, hits, sure: doubt.length ? sum(doubt) / doubt.length : 0 };
}
