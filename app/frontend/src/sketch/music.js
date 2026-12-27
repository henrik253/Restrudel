// music.js: sound and movement of the songs. The movement is a pure function of the time, so it never drifts away
// from the sound.
import { SONGS } from './examples.js';
import { look, move, hueOf } from './look.js';
import { weave } from './lace.js';
export const PHI = 1.618033988749895;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  mix = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => {
  t = clamp(t);
  return t * t * (3 - 2 * t);
};
// the easing of the whole site: cubic-bezier(.618, 0, .382, 1)
export const ease = (x) => {
  x = clamp(x);
  let t = x;
  for (let i = 0; i < 6; i++) {
    const f = 3 * (1 - t) ** 2 * t * 0.618 + 3 * (1 - t) * t * t * 0.382 + t ** 3 - x,
      d = 3 * (1 - t) ** 2 * 0.618 + 6 * (1 - t) * t * (0.382 - 0.618) + 3 * t * t * (1 - 0.382);
    t -= f / (d || 1);
  }
  return t * t * (3 - 2 * t);
};

export const tail = 2.618; // seconds until the light of the last note has gone
const looks = new Map();

// A song the way Strudel plays its code. from: the name of an example, or a score (README.md). fast, back, synth: the
// three small changes a visitor can make to the code.
// look: the drawing, when it is already chosen. The recording and the code of one result share it, although their
// notes are not quite the same.
export function song(from, { fast = false, back = false, synth = false, rounds, figure } = {}) {
  const c = typeof from === 'string' ? SONGS[from] : from,
    id = typeof from === 'string' ? from : (c.id ?? c.title),
    n = rounds ?? c.rounds,
    one = c.bars * c.beat,
    sec = 60 / (c.bpm * (fast ? 1.5 : 1)),
    list = [];
  for (let r = 0; r < n; r++)
    for (const [i, [s, l, p, v, lead, , ...spots]] of c.notes.entries()) {
      let b = s / 100;
      const d = l / 100,
        k = Math.floor(b / c.beat + 1e-6);
      // .rev() mirrors every cycle
      if (back) b = c.mirror ? c.mirror[i] / 100 : (2 * k + 1) * c.beat - b - d;
      list.push({
        b: b + r * one,
        t: (b + r * one) * sec,
        d: Math.max(0.12, d * sec),
        p,
        v: v / 100,
        lead: !!lead,
        spots,
      });
    }
  list.sort((x, y) => x.b - y.b || x.p - y.p);
  const tones = list.filter((x) => x.p >= 0);
  // notes in quick succession get less light and less push each, so that nothing flickers
  for (const l of [tones, list.filter((x) => x.p < 0)]) {
    let at = -9,
      soft = 1;
    for (const x of l) {
      if (x.t - at > 0.03) {
        soft = clamp((x.t - at) / 0.42, 0.14, 1);
        at = x.t;
      }
      x.soft = soft;
    }
  }
  // in a chord of five notes and more the inner voices shine less: otherwise the whole drawing glitters, and nobody
  // sees the line of the melody
  for (let i = 0, j; i < tones.length; i = j) {
    j = i;
    while (j < tones.length && tones[j].t - tones[i].t < 0.03) j++;
    for (let k = i; k < j; k++) tones[k].glow = j - i < 5 || k === i || k === j - 1 ? 1 : 0.21;
  }
  const ps = tones.map((x) => x.p),
    key = c.notes.length + id;
  // a small change to the code changes the movement, not the figure
  if (c.look) looks.set(key, c.look);
  else if (!looks.has(key)) looks.set(key, Object.assign(look(c, figure), { id: key }));
  // one movement lasts about two seconds: half a bar, a bar, or several short ones
  const steps = [c.beat / 2, c.beat, c.beat * 2, c.beat * 4].filter(
      (x) => x >= 1.5 && Math.abs(one / x - Math.round(one / x)) < 0.01,
    ),
    step = steps.sort((a, b) => Math.abs(Math.log((a * sec) / 2.3)) - Math.abs(Math.log((b * sec) / 2.3)))[0] ?? c.beat,
    beaten = tones.length < list.length;
  // the second part of the drawing: the second half of a long loop, or every second round of a short one
  const half = one / step / 2,
    part =
      half >= 2 && half % 1 === 0 && half * step * sec > 5.5
        ? half
        : (one / step) * Math.max(1, Math.ceil(6.5 / (one * sec)));
  const s = {
    ...c,
    id,
    fast,
    back,
    synth,
    sec,
    list,
    step,
    part,
    beaten,
    beats: n * one,
    length: n * one * sec,
    round: one * sec,
    low: ps.length ? Math.min(...ps) : 48,
    high: ps.length ? Math.max(...ps) : 60,
    look: looks.get(key),
    rounds_: n,
    led: tones.some((x) => x.lead),
  };
  s.poses = poses(s);
  s.weave = weave(s);
  return s;
}

// The notes lead the folds: a busy bar folds the sheet deeper, a high melody turns its face to us, a low one lays it
// down.
function poses(s) {
  const n = Math.max(1, Math.round(s.beats / s.step)),
    many = Array(n).fill(0),
    high = Array(n).fill(0),
    tops = Array(n).fill(0);
  for (const x of s.list) {
    const k = Math.min(n - 1, Math.floor(x.b / s.step + 1e-6));
    many[k] += 1;
    if (x.lead) {
      high[k] += x.p * x.d;
      tops[k] += x.d;
    }
  }
  const h = high.map((x, k) => (tops[k] ? x / tops[k] : null)),
    span = (l) => {
      const v = l.filter((x) => x !== null),
        a = Math.min(...v),
        b = Math.max(...v);
      return (x) => (x === null || b - a < 1e-6 ? 0.5 : (x - a) / (b - a));
    },
    M = span(many),
    T = span(h),
    out = [];
  for (let k = 0; k < n; k++) {
    let fold = mix(1.55, 2.36, M(many[k])),
      tilt = mix(-0.86, -0.1, T(h[k]));
    const b = out[k - 1];
    if (b) {
      if (Math.abs(fold - b.fold) < 0.34) fold = b.fold > 2 ? b.fold - 0.4 : b.fold + 0.4;
      if (Math.abs(tilt - b.tilt) < 0.3) tilt = b.tilt < -0.5 ? b.tilt + 0.36 : b.tilt - 0.36;
    }
    out.push({ fold, tilt });
  }
  return out;
}

// low notes are wide rings at the rim, high notes small rings near the middle
export const radius = (p, low = 36, high = 88) => mix(0.93, 0.16, clamp((p - low) / (high - low)));
// drums have no tone, so they get no ink: they shake the sheet. [where the wave begins, how strong it is, how hard it
// lifts the drawing]
const DRUMS = {
  1: [0, 1.5, 1],
  2: [0.62, 1.0, 0.62],
  3: [0.9, 0.25, 0.06],
  4: [0.9, 0.4, 0.12],
  5: [0.5, 0.8, 0.5],
  6: [0.75, 0.4, 0.2],
  7: [0.35, 1.0, 0.6],
  8: [0.8, 0.5, 0.25],
};

// What the drawing does at second t of a song; writes how the circles of the sheet move and which tones and petals
// are inked, and returns the rest.
const TAU = Math.PI * 2;

export function dance(s, t, rings, out = {}) {
  rings.fill(0);
  const { look: L } = s,
    p = L.p,
    pairs = (p + 1) / 2,
    lo = s.low - 3,
    hi = s.high + 3,
    tones = out.tones ?? new Float32Array(240),
    put = (...x) => {
      if (inked < 60) tones.set(x, 4 * inked++);
    },
    dry = new Map(),
    hits = Array(pairs).fill(0),
    fresh = Array(pairs).fill(0);
  let energy = 0,
    bloom = 0,
    kick = 0,
    beat = 0,
    inked = 0;
  const wave = (from, front, push) => {
    for (let i = 0; i < 256; i++) {
      const x = Math.abs(i / 255 - from) - front,
        g = Math.exp(-((x / 0.089) ** 2));
      if (g > 0.01) rings[i * 4 + 1] += push * g * Math.sin(x * 26);
    }
  };
  for (const n of s.list) {
    const age = t - n.t;
    if (age < 0) break;
    const at = n.p < 0 ? -1 : L.pair[n.p % 12],
      tone = n.p < 0 ? 0 : L.hue[n.p % 12];
    // water colour: a tone paints its own pair of petals, left and right alike. The first coat stays, a new stroke is
    // wet and strong and dries within two seconds
    if (at >= 0) {
      hits[at] += n.v;
      if (age < 7)
        fresh[at] = Math.max(
          fresh[at],
          (0.3 + 0.62 * n.v) * mix(0.55, 1, n.soft) * smooth(age / 0.16) * Math.exp(-age / 1.7),
        );
    }
    if (n.p < 0) {
      if (age < 1.6) {
        const [from, push, lift] = DRUMS[-n.p] ?? DRUMS[3];
        beat += n.v * lift * smooth(age / 0.045) * Math.exp(-age / 0.17);
        energy += 0.5 * n.v * lift * Math.exp(-age / 0.3);
        if (n.p === -1 || n.p === -2 || n.p === -7)
          wave(from, age * 0.62, 0.021 * push * n.v * mix(0.4, 1, n.soft) * Math.exp(-age / 0.34) * smooth(age / 0.08));
      }
      continue;
    }
    // the pen draws the circle of this tone, down both sides at once; the ink is wet at first, dries, and stays on
    // the paper for a while
    const r = radius(n.p, lo, hi),
      way = clamp(n.d * 0.9, 0.21, 0.9),
      stay = (n.lead ? 1 : 0.62) * mix(0.6, 1, n.v) * (0.42 * Math.exp(-age / 13) + 0.58 * Math.exp(-age / 1.1));
    if (age > 2.6) {
      if (stay > 0.03) dry.set(n.p, Math.max(dry.get(n.p) ?? 0, stay));
      if (age > 4.2) continue;
    } else put(r, stay, ease(age / way), Math.exp(-Math.max(0, age - way * 0.6) / 0.34) * (n.glow < 1 ? 0.5 : 1));
    const hold = age < n.d ? 1 : Math.exp(-(age - n.d) / mix(0.987, 0.55, n.soft)),
      a = n.v * mix(0.26, 1, n.soft) * smooth(age / mix(0.233, 0.089, n.soft)) * Math.exp(-age / 1.3) * hold;
    energy += a;
    kick += n.v * mix(0.4, 1, n.soft) * smooth(age / 0.055) * Math.exp(-age / 0.21);
    bloom += n.v * n.soft * smooth(age / 0.618) * Math.exp(-age / 1.1);
    // and a band of its colour lies on that circle as long as it sounds
    const band = Math.min(1, 1.5 * a) * n.glow;
    if (band > 0.02)
      for (let i = Math.max(0, Math.floor((r - 0.11) * 255)); i <= Math.min(255, (r + 0.11) * 255); i++) {
        const g = band * Math.exp(-(((i / 255 - r) / 0.042) ** 2));
        rings[i * 4 + 2] += g;
        rings[i * 4 + 3] += g * tone;
      }
    // every note runs outwards and inwards like a drop in water
    if (age < 1.6 && (n.lead || (n.glow === 1 && !s.led)))
      wave(r, age * 0.42, 0.018 * n.v * n.soft * Math.exp(-age / 0.5) * smooth(age / 0.144) * (s.beaten ? 0.6 : 1));
  }
  for (const [q, a] of dry) put(radius(q, lo, hi), a, 1, 0);
  const bar = Math.max(0, t / s.sec / s.step),
    k = Math.floor(bar),
    f = bar - k,
    go = ease(clamp(f / 0.618)),
    P = (i) => s.poses[clamp(i, 0, s.poses.length - 1)];
  const end = smooth((t - s.length) / tail),
    rise = smooth(t / 1.618),
    hit = Math.min(1, s.beaten ? beat : kick),
    swell = 1 - Math.exp(-0.8 * bloom);
  // the second part of the drawing comes from the middle outwards, in about a second and a half
  const q = bar / s.part,
    half = Math.floor(q),
    change = k < 1 || t > s.length ? 1 : smooth(((q - half) * s.part * s.step * s.sec) / 1.5),
    m = half % 2 ? change : half ? 1 - change : 0,
    flow = 0.4 * bar + 0.6 * (k ? k - 1 + go : 0);
  const A = move(L.a, flow, hit, swell),
    B = m > 0 ? move(L.b, flow, hit, swell) : A;
  out.pulse = [flow, hit, swell];
  out.figure = A.figure;
  out.next = B.figure;
  out.mix = m;
  out.look = L;
  out.whirl = 1;
  // the notes open the flower and each one lifts it a little (more than .2 flickers), a rest lets it close
  out.cup = 0.36 + 0.3 * swell + 0.2 * Math.min(1, kick);
  // a figure goes straight to its fold (aim), the whirlpool folds itself up from nothing (fold)
  out.aim = k === 0 ? P(0).fold : mix(P(k - 1).fold, P(k).fold, go);
  out.fold = out.aim * rise * (1 - end);
  out.tilt = k === 0 ? P(0).tilt * smooth(t / 3) : mix(P(k - 1).tilt, P(k).tilt, go);
  out.shift = m > 0 ? mix(-L.a.first, L.shift2, m) : -L.a.first;
  out.turn = out.shift * TAU + mix(A.turn, B.turn, m) + 0;
  out.lace = { weave: s.weave, now: bar, sec: s.step * s.sec, p, kick: hit };
  out.tones = tones;
  out.inked = inked;
  out.id = s.id;
  out.sound = rise * (1 - end);
  out.energy = energy;
  out.done = t > s.length + tail;
  const petals = (out.petals = new Float32Array(32));
  for (let i = 0; i < p; i++) {
    const j = (i * L.wind) % p;
    const c = Math.min(j, p - j);
    petals[2 * i] = Math.min(1.35, (0.36 + 0.28 * (1 - Math.exp(-hits[c] / 5))) * rise + 0.8 * fresh[c]);
    petals[2 * i + 1] = hueOf(j, p);
  }
  return out;
}

// How loud is a song? The energy of all its tones and drums, weighted a little like an ear does; the factor brings
// every song to the same loudness.
// drums: level, seconds until most of it has gone
const HITS = {
  1: [0.62, 0.16],
  2: [0.34, 0.09],
  3: [0.1, 0.03],
  4: [0.11, 0.13],
  5: [0.3, 0.09],
  6: [0.2, 0.03],
  7: [0.42, 0.16],
  8: [0.13, 0.5],
};

export function loud(s) {
  let e = 0;
  for (const n of s.list) {
    if (n.p < 0) {
      const [level, tau] = HITS[-n.p] ?? HITS[3];
      e += (((level * n.v) ** 2 * tau) / 2) * (n.p === -1 ? 0.5 : 1);
      continue;
    }
    const f = 440 * 2 ** ((n.p - 69) / 12),
      tau = 1.5 * (262 / f) ** 0.5,
      v = (s.synth ? 0.3 : 0.2) * n.v * Math.min(1.25, (330 / f) ** 0.3);
    e += ((v * v * tau) / 2) * (1 - Math.exp((-2 * (n.d + 0.2)) / tau)) * clamp(f / 130, 0.35, 1);
  }
  return clamp(LEVEL / Math.sqrt(e / Math.max(1, s.length)), 0.4, 3);
}

const LEVEL = 0.325; // fitted to nine pieces that were measured: at most 1.3 dB off
// An iPhone in silent mode mutes the sound of a page. navigator.audioSession prevents that, but not for a page inside
// a frame, as in claude.ai. There a silent <audio> helps, started in the same tap and running as long as the music
// does.
let hush = null,
  wanted = false;

function loudspeaker(on) {
  wanted = on;
  try {
    if (navigator.audioSession) {
      navigator.audioSession.type = 'playback';
      if (self === top) return;
    }
    if (!(
      /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    ))
      return;
    if (!hush) {
      const n = 8000,
        b = new DataView(new ArrayBuffer(44 + n)),
        text = (at, s) => {
          for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i));
        };
      text(0, 'RIFF');
      b.setUint32(4, 36 + n, true);
      text(8, 'WAVEfmt ');
      b.setUint32(16, 16, true);
      b.setUint16(20, 1, true);
      b.setUint16(22, 1, true);
      b.setUint32(24, 8000, true);
      b.setUint32(28, 16000, true);
      b.setUint16(32, 2, true);
      b.setUint16(34, 16, true);
      text(36, 'data');
      b.setUint32(40, n, true);
      hush = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' })));
      hush.loop = true;
      hush.disableRemotePlayback = true;
    }
    if (on) hush.play().catch(() => {});
    else hush.pause();
  } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (hush) {
    if (document.hidden) hush.pause();
    else if (wanted) hush.play().catch(() => {});
  }
});
// Noise between -1 and 1 that is the same every time. The sample recording is heard by the converter:
// with other noise it would get other notes, and another drawing.
const noise = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 2 ** 31 - 1;
};

// The instrument: a struck string with the overtones 1, 2, 3, 5, 8 and 13, eight drums, and a hall. ctx: the
// loudspeaker of the page, or a recording in memory
function studio(ctx) {
  const wave = (h) => {
      const re = new Float32Array(14),
        im = new Float32Array(14);
      for (const [k, a] of Object.entries(h)) im[k] = a;
      return ctx.createPeriodicWave(re, im);
    },
    voices = new Set(),
    rate = ctx.sampleRate;
  const low = ctx.createBiquadFilter(),
    dark = wave({ 1: 1, 2: 0.4, 3: 0.16, 5: 0.03 }),
    bright = wave({ 2: 0.1, 3: 0.3, 5: 0.3, 8: 0.18, 13: 0.08 });
  low.type = 'lowpass';
  low.frequency.value = 1500;
  low.Q.value = 3;
  const out = ctx.createGain(),
    skins = ctx.createGain(),
    room = ctx.createGain(),
    comp = ctx.createDynamicsCompressor(),
    dry = ctx.createGain(),
    wet = ctx.createGain(),
    hall = ctx.createConvolver(),
    master = ctx.createGain(),
    len = Math.round(rate * 2.618),
    ir = ctx.createBuffer(2, len, rate),
    hiss = ctx.createBuffer(1, rate, rate);
  const hum = noise(1);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len;
      y += (hum() - y) * mix(0.6, 0.06, Math.sqrt(x));
      d[i] = y * Math.exp(-6.2 * x) * Math.min(1, i / 400);
    }
  }
  {
    const d = hiss.getChannelData(0);
    for (let i = 0; i < rate; i++) d[i] = hum();
  }
  hall.buffer = ir;
  dry.gain.value = 0.8;
  wet.gain.value = 0.85;
  out.gain.value = 0.55;
  skins.gain.value = 0.55;
  room.gain.value = 0.16;
  low.connect(out);
  comp.threshold.value = -16;
  comp.ratio.value = 3;
  out.connect(dry).connect(comp);
  out.connect(hall).connect(wet).connect(comp);
  skins.connect(dry);
  skins.connect(room).connect(hall);
  comp.connect(master).connect(ctx.destination);
  const keep = (o, end) => {
    voices.add(o);
    o.onended = () => {
      voices.delete(o);
      end();
    };
  };
  // the drums: a skin is a tone that falls, wires and metal are filtered hiss
  const skin = (at, v, from, to, slide, tau, type = 'sine') => {
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + slide);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(v, at + 0.002);
    g.gain.setTargetAtTime(0, at + 0.008, tau);
    o.connect(g).connect(skins);
    o.start(at);
    o.stop(at + tau * 7 + 0.02);
    keep(o, () => g.disconnect());
  };
  const wires = (at, v, type, f, q, tau, bursts = [0]) => {
    const o = ctx.createBufferSource(),
      b = ctx.createBiquadFilter(),
      g = ctx.createGain();
    o.buffer = hiss;
    o.loop = true;
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    g.gain.setValueAtTime(0, at);
    for (const d of bursts) {
      g.gain.setValueAtTime(v, at + d + 0.001);
      g.gain.setTargetAtTime(0, at + d + 0.002, d === bursts.at(-1) ? tau : 0.006);
    }
    o.connect(b).connect(g).connect(skins);
    o.start(at, (at * 7.3) % 0.9);
    o.stop(at + bursts.at(-1) + tau * 7 + 0.02);
    keep(o, () => {
      b.disconnect();
      g.disconnect();
    });
  };
  const DRUM = {
    1: (at, v) => {
      skin(at, 0.95 * v, 132, 46, 0.085, 0.115);
      wires(at, 0.1 * v, 'lowpass', 1800, 0.5, 0.008);
    },
    2: (at, v) => {
      skin(at, 0.34 * v, 236, 172, 0.04, 0.045, 'triangle');
      wires(at, 0.4 * v, 'highpass', 1600, 0.5, 0.065);
    },
    3: (at, v) => wires(at, 0.22 * v, 'highpass', 7600, 0.7, 0.017),
    4: (at, v) => wires(at, 0.2 * v, 'highpass', 6900, 0.7, 0.105),
    5: (at, v) => wires(at, 0.62 * v, 'bandpass', 1450, 1.3, 0.07, [0, 0.011, 0.023]),
    6: (at, v) => {
      skin(at, 0.3 * v, 1720, 1610, 0.01, 0.011, 'triangle');
      skin(at, 0.16 * v, 820, 790, 0.01, 0.016);
    },
    7: (at, v) => skin(at, 0.62 * v, 176, 96, 0.13, 0.12),
    8: (at, v) => {
      wires(at, 0.15 * v, 'highpass', 5200, 0.6, 0.42);
      wires(at, 0.1 * v, 'bandpass', 3300, 4, 0.16);
    },
  };
  function strike(n, at, synth) {
    if (n.p < 0) return (DRUM[-n.p] ?? DRUM[3])(at, n.v);
    const f = 440 * 2 ** ((n.p - 69) / 12),
      long = 1.5 * (262 / f) ** 0.5,
      pan = ctx.createStereoPanner();
    pan.pan.value = clamp((n.p - 62) / 60, -0.5, 0.5);
    pan.connect(synth ? low : out);
    for (const [w, level, tau] of synth
      ? [[null, 0.12, 0.8]]
      : [
          [dark, 0.2, long],
          [bright, 0.11 * n.v, long * 0.24],
        ]) {
      const o = ctx.createOscillator(),
        g = ctx.createGain();
      if (w) o.setPeriodicWave(w);
      else o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = w === dark ? 0 : 2.5;
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(level * n.v * Math.min(1.25, (330 / f) ** 0.3), at + 0.005);
      g.gain.setTargetAtTime(0, at + 0.006, tau);
      const off = at + n.d + 0.1;
      g.gain.setTargetAtTime(0, off, 0.16);
      o.connect(g).connect(pan);
      o.start(at);
      o.stop(off + 1.1);
      keep(o, () => {
        g.disconnect();
        if (w !== bright) pan.disconnect();
      });
    }
  }
  return { master, strike, voices, out };
}

export function createPlayer() {
  let ctx,
    desk,
    timer,
    piece = null,
    t0 = 0,
    next = 0;
  const start = () => {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    desk = studio(ctx);
  };
  const player = {
    get piece() {
      return piece;
    },
    get context() {
      return ctx;
    },
    ready() {
      loudspeaker(true);
      if (!ctx) start();
      player.wake();
      return ctx;
    },
    // after a locked screen an iPhone may say "running" while its clock stands still; only suspend and resume start
    // it again (WebKit bug 202846)
    wake() {
      if (ctx.state !== 'running') ctx.resume();
      const was = ctx.currentTime;
      setTimeout(() => {
        if (ctx.state === 'running' && ctx.currentTime === was) ctx.suspend().then(() => ctx.resume());
      }, 500);
    },
    get time() {
      return piece ? ctx.currentTime - t0 - Math.min(0.25, ctx.outputLatency || ctx.baseLatency || 0) : 0;
    },
    // from, to: seconds of the piece
    play(p, { wait = 0, from = 0, to = Infinity } = {}) {
      player.stop();
      player.ready();
      desk.master.gain.setTargetAtTime((p.gain ??= loud(p)), ctx.currentTime, 0.05);
      piece = p;
      t0 = ctx.currentTime + 0.16 + wait - from;
      next = p.list.findIndex((n) => n.t >= from - 0.01);
      if (next < 0) next = p.list.length;
      const more = () => {
        const until = ctx.currentTime - t0 + 0.7;
        while (piece && next < piece.list.length && piece.list[next].t < Math.min(until, to - 0.02)) {
          const n = piece.list[next++];
          desk.strike(n, Math.max(ctx.currentTime, t0 + n.t), piece.synth);
        }
      };
      more();
      timer = setInterval(more, 200);
    },
    stop() {
      clearInterval(timer);
      if (ctx) {
        for (const o of desk.voices)
          try {
            o.stop(ctx.currentTime + 0.05);
          } catch {}
        desk.voices.clear();
      }
      piece = null;
      loudspeaker(false);
    },
    // the same instrument plays into the memory instead of the loudspeaker: a recording to try the converter with
    async record(p, rate = 44100) {
      const c = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(
          2,
          Math.ceil((p.length + 1.6) * rate),
          rate,
        ),
        d = studio(c);
      d.master.gain.value = loud(p);
      for (const n of p.list) d.strike(n, 0.1 + n.t, p.synth);
      return new Promise((ok, no) => {
        c.oncomplete = (e) => ok(e.renderedBuffer);
        c.startRendering()?.catch?.(no);
      });
    },
  };
  return player;
}
