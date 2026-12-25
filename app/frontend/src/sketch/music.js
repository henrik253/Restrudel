// music.js: sound and movement of the songs. The movement is a pure function of the time, so it never drifts away from the sound.
import { SONGS } from './examples.js'; import { look, move, hueOf } from './look.js'; import { weave } from './lace.js';
export const PHI = 1.618033988749895;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
// the easing of the whole site: cubic-bezier(.618, 0, .382, 1)
export const ease = (x) => { x = clamp(x); let t = x; for (let i = 0; i < 6; i++) { const f = 3 * (1 - t) ** 2 * t * .618 + 3 * (1 - t) * t * t * .382 + t ** 3 - x, d = 3 * (1 - t) ** 2 * .618 + 6 * (1 - t) * t * (.382 - .618) + 3 * t * t * (1 - .382); t -= f / (d || 1); } return t * t * (3 - 2 * t); };

export const tail = 2.618;   // seconds until the light of the last note has gone
const looks = new Map();

// A song the way Strudel plays its code. from: the name of an example, or a score (SPEC.md). fast, back, synth: the three small changes a visitor can make to the code.
// look: the drawing, when it is already chosen. The recording and the code of one result share it, although their notes are not quite the same.
export function song(from, { fast = false, back = false, synth = false, rounds } = {}) {
  const c = typeof from === 'string' ? SONGS[from] : from, id = typeof from === 'string' ? from : c.id ?? c.title, n = rounds ?? c.rounds, one = c.bars * c.beat, sec = 60 / (c.bpm * (fast ? 1.5 : 1)), list = [];
  for (let r = 0; r < n; r++) for (const [i, [s, l, p, v, lead, , ...spots]] of c.notes.entries()) {
    let b = s / 100; const d = l / 100, k = Math.floor(b / c.beat + 1e-6);
    if (back) b = c.mirror ? c.mirror[i] / 100 : (2 * k + 1) * c.beat - b - d;                                                                      // .rev() mirrors every cycle
    list.push({ b: b + r * one, t: (b + r * one) * sec, d: Math.max(.12, d * sec), p, v: v / 100, lead: !!lead, spots });
  }
  list.sort((x, y) => x.b - y.b || x.p - y.p); const tones = list.filter((x) => x.p >= 0);
  // notes in quick succession get less light and less push each, so that nothing flickers
  for (const l of [tones, list.filter((x) => x.p < 0)]) { let at = -9, soft = 1; for (const x of l) { if (x.t - at > .03) { soft = clamp((x.t - at) / .42, .14, 1); at = x.t; } x.soft = soft; } }
  // in a chord of five notes and more the inner voices shine less: otherwise the whole drawing glitters, and nobody sees the line of the melody
  for (let i = 0, j; i < tones.length; i = j) { j = i; while (j < tones.length && tones[j].t - tones[i].t < .03) j++; for (let k = i; k < j; k++) tones[k].glow = j - i < 5 || k === i || k === j - 1 ? 1 : .21; }
  const ps = tones.map((x) => x.p), key = c.notes.length + id; if (c.look) looks.set(key, c.look); else if (!looks.has(key)) looks.set(key, { ...look(c), id: key });      // a small change to the code changes the movement, not the figure
  // one movement lasts about two seconds: half a bar, a bar, or several short ones
  const steps = [c.beat / 2, c.beat, c.beat * 2, c.beat * 4].filter((x) => x >= 1.5 && Math.abs(one / x - Math.round(one / x)) < .01), step = steps.sort((a, b) => Math.abs(Math.log(a * sec / 2.3)) - Math.abs(Math.log(b * sec / 2.3)))[0] ?? c.beat, beaten = tones.length < list.length;
  // the second part of the drawing: the second half of a long loop, or every second round of a short one
  const half = one / step / 2, part = half >= 2 && half % 1 === 0 && half * step * sec > 5.5 ? half : one / step * Math.max(1, Math.ceil(6.5 / (one * sec)));
  const s = { ...c, id, fast, back, synth, sec, list, step, part, beaten, beats: n * one, length: n * one * sec, round: one * sec, low: ps.length ? Math.min(...ps) : 48, high: ps.length ? Math.max(...ps) : 60, look: looks.get(key), rounds_: n, led: tones.some((x) => x.lead) }; s.poses = poses(s); s.weave = weave(s); return s;
}

// The notes lead the folds: a busy bar folds the sheet deeper, a high melody turns its face to us, a low one lays it down.
function poses(s) {
  const n = Math.max(1, Math.round(s.beats / s.step)), many = Array(n).fill(0), high = Array(n).fill(0), tops = Array(n).fill(0);
  for (const x of s.list) { const k = Math.min(n - 1, Math.floor(x.b / s.step + 1e-6)); many[k] += 1; if (x.lead) { high[k] += x.p * x.d; tops[k] += x.d; } }
  const h = high.map((x, k) => (tops[k] ? x / tops[k] : null)), span = (l) => { const v = l.filter((x) => x !== null), a = Math.min(...v), b = Math.max(...v); return (x) => (x === null || b - a < 1e-6 ? .5 : (x - a) / (b - a)); }, M = span(many), T = span(h), out = [];
  for (let k = 0; k < n; k++) {
    let fold = mix(1.55, 2.36, M(many[k])), tilt = mix(-.86, -.10, T(h[k])); const b = out[k - 1];
    if (b) { if (Math.abs(fold - b.fold) < .34) fold = b.fold > 2 ? b.fold - .40 : b.fold + .40; if (Math.abs(tilt - b.tilt) < .3) tilt = b.tilt < -.5 ? b.tilt + .36 : b.tilt - .36; }
    out.push({ fold, tilt });
  }
  return out;
}
// low notes are wide rings at the rim, high notes small rings near the middle
export const radius = (p, low = 36, high = 88) => mix(.93, .16, clamp((p - low) / (high - low)));
// drums have no tone, so they get no ink: they shake the sheet. [where the wave begins, how strong it is, how hard it lifts the drawing]
const DRUMS = { 1: [0, 1.5, 1], 2: [.62, 1.0, .62], 3: [.9, .25, .06], 4: [.9, .4, .12], 5: [.5, .8, .5], 6: [.75, .4, .2], 7: [.35, 1.0, .6], 8: [.8, .5, .25] };

// What the drawing does at second t of a song; writes how the circles of the sheet move and which tones and petals are inked, and returns the rest.
const TAU = Math.PI * 2;
export function dance(s, t, rings, out = {}) {
  rings.fill(0); const { look: L } = s, p = L.p, pairs = (p + 1) / 2, lo = s.low - 3, hi = s.high + 3, tones = out.tones ?? new Float32Array(240), put = (...x) => { if (inked < 60) tones.set(x, 4 * inked++); }, dry = new Map(), hits = Array(pairs).fill(0), fresh = Array(pairs).fill(0);
  let energy = 0, bloom = 0, kick = 0, beat = 0, inked = 0; const wave = (from, front, push) => { for (let i = 0; i < 256; i++) { const x = Math.abs(i / 255 - from) - front, g = Math.exp(-((x / .089) ** 2)); if (g > .01) rings[i * 4 + 1] += push * g * Math.sin(x * 26); } };
  for (const n of s.list) {
    const age = t - n.t; if (age < 0) break;
    const at = n.p < 0 ? -1 : L.pair[n.p % 12], tone = n.p < 0 ? 0 : L.hue[n.p % 12];
    // water colour: a tone paints its own pair of petals, left and right alike. The first coat stays, a new stroke is wet and strong and dries within two seconds
    if (at >= 0) { hits[at] += n.v; if (age < 7) fresh[at] = Math.max(fresh[at], (.30 + .62 * n.v) * mix(.55, 1, n.soft) * smooth(age / .16) * Math.exp(-age / 1.7)); }
    if (n.p < 0) { if (age < 1.6) { const [from, push, lift] = DRUMS[-n.p] ?? DRUMS[3]; beat += n.v * lift * smooth(age / .045) * Math.exp(-age / .17); energy += .5 * n.v * lift * Math.exp(-age / .3); if (n.p === -1 || n.p === -2 || n.p === -7) wave(from, age * .62, .021 * push * n.v * mix(.4, 1, n.soft) * Math.exp(-age / .34) * smooth(age / .08)); } continue; }
    // the pen draws the circle of this tone, down both sides at once; the ink is wet at first, dries, and stays on the paper for a while
    const r = radius(n.p, lo, hi), way = clamp(n.d * .9, .21, .9), stay = (n.lead ? 1 : .62) * mix(.6, 1, n.v) * (.42 * Math.exp(-age / 13) + .58 * Math.exp(-age / 1.1));
    if (age > 2.6) { if (stay > .03) dry.set(n.p, Math.max(dry.get(n.p) ?? 0, stay)); if (age > 4.2) continue; } else put(r, stay, ease(age / way), Math.exp(-Math.max(0, age - way * .6) / .34) * (n.glow < 1 ? .5 : 1));
    const hold = age < n.d ? 1 : Math.exp(-(age - n.d) / mix(.987, .55, n.soft)), a = n.v * mix(.26, 1, n.soft) * smooth(age / mix(.233, .089, n.soft)) * Math.exp(-age / 1.3) * hold;
    energy += a; kick += n.v * mix(.4, 1, n.soft) * smooth(age / .055) * Math.exp(-age / .21); bloom += n.v * n.soft * smooth(age / .618) * Math.exp(-age / 1.1);
    // and a band of its colour lies on that circle as long as it sounds
    const band = Math.min(1, 1.5 * a) * n.glow; if (band > .02) for (let i = Math.max(0, Math.floor((r - .11) * 255)); i <= Math.min(255, (r + .11) * 255); i++) { const g = band * Math.exp(-(((i / 255 - r) / .042) ** 2)); rings[i * 4 + 2] += g; rings[i * 4 + 3] += g * tone; }
    // every note runs outwards and inwards like a drop in water
    if (age < 1.6 && (n.lead || n.glow === 1 && !s.led)) wave(r, age * .42, .018 * n.v * n.soft * Math.exp(-age / .5) * smooth(age / .144) * (s.beaten ? .6 : 1));
  }
  for (const [q, a] of dry) put(radius(q, lo, hi), a, 1, 0);
  const bar = Math.max(0, t / s.sec / s.step), k = Math.floor(bar), f = bar - k, go = ease(clamp(f / .618)), P = (i) => s.poses[clamp(i, 0, s.poses.length - 1)];
  const end = smooth((t - s.length) / tail), rise = smooth(t / 1.618), hit = Math.min(1, s.beaten ? beat : kick), swell = 1 - Math.exp(-.8 * bloom);
  // the second part of the drawing comes from the middle outwards, in about a second and a half
  const q = bar / s.part, half = Math.floor(q), change = k < 1 || t > s.length ? 1 : smooth((q - half) * s.part * s.step * s.sec / 1.5), m = half % 2 ? change : half ? 1 - change : 0, flow = .4 * bar + .6 * (k ? k - 1 + go : 0);
  const A = move(L.a, flow, hit, swell), B = m > 0 ? move(L.b, flow, hit, swell) : A;
  out.pulse = [flow, hit, swell]; out.figure = A.figure; out.next = B.figure; out.mix = m; out.look = L; out.whirl = 1; out.cup = .36 + .30 * swell + .2 * Math.min(1, kick);   // the notes open the flower and each one lifts it a little (more than .2 flickers), a rest lets it close
  out.aim = k === 0 ? P(0).fold : mix(P(k - 1).fold, P(k).fold, go); out.fold = out.aim * rise * (1 - end);   // a figure goes straight to its fold (aim), the whirlpool folds itself up from nothing (fold)
  out.tilt = k === 0 ? P(0).tilt * smooth(t / 3) : mix(P(k - 1).tilt, P(k).tilt, go);
  out.shift = mix(-L.a.first, L.shift2, m); out.turn = out.shift * TAU + mix(A.turn, B.turn, m) + 0;
  out.lace = { weave: s.weave, now: bar, sec: s.step * s.sec, p, kick: hit }; out.tones = tones; out.inked = inked; out.id = s.id; out.sound = rise * (1 - end); out.energy = energy; out.done = t > s.length + tail;
  const petals = out.petals = new Float32Array(32); for (let i = 0; i < p; i++) { const j = i * L.wind % p; const c = Math.min(j, p - j); petals[2 * i] = Math.min(1.35, (.36 + .28 * (1 - Math.exp(-hits[c] / 5))) * rise + .8 * fresh[c]); petals[2 * i + 1] = hueOf(j, p); }
  return out;
}

// How loud is a song? The energy of all its tones and drums, weighted a little like an ear does; the factor brings every song to the same loudness.
const HITS = { 1: [.62, .16], 2: [.34, .09], 3: [.10, .03], 4: [.11, .13], 5: [.30, .09], 6: [.20, .03], 7: [.42, .16], 8: [.13, .5] };      // drums: level, seconds until most of it has gone
export function loud(s) {
  let e = 0; for (const n of s.list) { if (n.p < 0) { const [level, tau] = HITS[-n.p] ?? HITS[3]; e += (level * n.v) ** 2 * tau / 2 * (n.p === -1 ? .5 : 1); continue; } const f = 440 * 2 ** ((n.p - 69) / 12), tau = 1.5 * (262 / f) ** .5, v = (s.synth ? .30 : .20) * n.v * Math.min(1.25, (330 / f) ** .3); e += v * v * tau / 2 * (1 - Math.exp(-2 * (n.d + .2) / tau)) * clamp(f / 130, .35, 1); }
  return clamp(LEVEL / Math.sqrt(e / Math.max(1, s.length)), .4, 3);
}
const LEVEL = .325;      // fitted to nine pieces that were measured: at most 1.3 dB off
// An iPhone in silent mode mutes the sound of a page. navigator.audioSession prevents that, but not for a page inside a frame, as in claude.ai.
// There a silent <audio> helps, started in the same tap and running as long as the music does.
let hush = null, wanted = false;
function loudspeaker(on) {
  wanted = on;
  try {
    if (navigator.audioSession) { navigator.audioSession.type = 'playback'; if (self === top) return; }
    if (!(/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))) return;
    if (!hush) {
      const n = 8000, b = new DataView(new ArrayBuffer(44 + n)), text = (at, s) => { for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i)); };
      text(0, 'RIFF'); b.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, n, true);
      hush = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); hush.loop = true; hush.disableRemotePlayback = true;
    }
    if (on) hush.play().catch(() => { }); else hush.pause();
  } catch { }
}
document.addEventListener('visibilitychange', () => { if (hush) { if (document.hidden) hush.pause(); else if (wanted) hush.play().catch(() => { }); } });
// Noise between -1 and 1 that is the same every time. The sample recording is heard by the converter:
// with other noise it would get other notes, and another drawing.
const noise = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 2 ** 31 - 1;
};
// The instrument: a struck string with the overtones 1, 2, 3, 5, 8 and 13, eight drums, and a hall. ctx: the loudspeaker of the page, or a recording in memory
function studio(ctx) {
  const wave = (h) => { const re = new Float32Array(14), im = new Float32Array(14); for (const [k, a] of Object.entries(h)) im[k] = a; return ctx.createPeriodicWave(re, im); }, voices = new Set(), rate = ctx.sampleRate;
  const low = ctx.createBiquadFilter(), dark = wave({ 1: 1, 2: .40, 3: .16, 5: .03 }), bright = wave({ 2: .10, 3: .30, 5: .30, 8: .18, 13: .08 }); low.type = 'lowpass'; low.frequency.value = 1500; low.Q.value = 3;
  const out = ctx.createGain(), skins = ctx.createGain(), room = ctx.createGain(), comp = ctx.createDynamicsCompressor(), dry = ctx.createGain(), wet = ctx.createGain(), hall = ctx.createConvolver(), master = ctx.createGain(), len = Math.round(rate * 2.618), ir = ctx.createBuffer(2, len, rate), hiss = ctx.createBuffer(1, rate, rate);
  const hum = noise(1); for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let y = 0; for (let i = 0; i < len; i++) { const x = i / len; y += (hum() - y) * mix(.6, .06, Math.sqrt(x)); d[i] = y * Math.exp(-6.2 * x) * Math.min(1, i / 400); } } { const d = hiss.getChannelData(0); for (let i = 0; i < rate; i++) d[i] = hum(); }
  hall.buffer = ir; dry.gain.value = .8; wet.gain.value = .85; out.gain.value = .55; skins.gain.value = .55; room.gain.value = .16; low.connect(out); comp.threshold.value = -16; comp.ratio.value = 3;
  out.connect(dry).connect(comp); out.connect(hall).connect(wet).connect(comp); skins.connect(dry); skins.connect(room).connect(hall); comp.connect(master).connect(ctx.destination);
  const keep = (o, end) => { voices.add(o); o.onended = () => { voices.delete(o); end(); }; };
  // the drums: a skin is a tone that falls, wires and metal are filtered hiss
  const skin = (at, v, from, to, slide, tau, type = 'sine') => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(from, at); o.frequency.exponentialRampToValueAtTime(to, at + slide); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + .002); g.gain.setTargetAtTime(0, at + .008, tau); o.connect(g).connect(skins); o.start(at); o.stop(at + tau * 7 + .02); keep(o, () => g.disconnect()); };
  const wires = (at, v, type, f, q, tau, bursts = [0]) => { const o = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain(); o.buffer = hiss; o.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.setValueAtTime(0, at); for (const d of bursts) { g.gain.setValueAtTime(v, at + d + .001); g.gain.setTargetAtTime(0, at + d + .002, d === bursts.at(-1) ? tau : .006); } o.connect(b).connect(g).connect(skins); o.start(at, (at * 7.3) % .9); o.stop(at + bursts.at(-1) + tau * 7 + .02); keep(o, () => { b.disconnect(); g.disconnect(); }); };
  const DRUM = {
    1: (at, v) => { skin(at, .95 * v, 132, 46, .085, .115); wires(at, .10 * v, 'lowpass', 1800, .5, .008); }, 2: (at, v) => { skin(at, .34 * v, 236, 172, .04, .045, 'triangle'); wires(at, .40 * v, 'highpass', 1600, .5, .065); }, 3: (at, v) => wires(at, .22 * v, 'highpass', 7600, .7, .017), 4: (at, v) => wires(at, .20 * v, 'highpass', 6900, .7, .105),
    5: (at, v) => wires(at, .62 * v, 'bandpass', 1450, 1.3, .07, [0, .011, .023]), 6: (at, v) => { skin(at, .30 * v, 1720, 1610, .01, .011, 'triangle'); skin(at, .16 * v, 820, 790, .01, .016); }, 7: (at, v) => skin(at, .62 * v, 176, 96, .13, .12), 8: (at, v) => { wires(at, .15 * v, 'highpass', 5200, .6, .42); wires(at, .10 * v, 'bandpass', 3300, 4, .16); },
  };
  function strike(n, at, synth) {
    if (n.p < 0) return (DRUM[-n.p] ?? DRUM[3])(at, n.v);
    const f = 440 * 2 ** ((n.p - 69) / 12), long = 1.5 * (262 / f) ** .5, pan = ctx.createStereoPanner(); pan.pan.value = clamp((n.p - 62) / 60, -.5, .5); pan.connect(synth ? low : out);
    for (const [w, level, tau] of synth ? [[null, .12, .8]] : [[dark, .20, long], [bright, .11 * n.v, long * .24]]) {
      const o = ctx.createOscillator(), g = ctx.createGain(); if (w) o.setPeriodicWave(w); else o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = w === dark ? 0 : 2.5;
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level * n.v * Math.min(1.25, (330 / f) ** .3), at + .005); g.gain.setTargetAtTime(0, at + .006, tau);
      const off = at + n.d + .1; g.gain.setTargetAtTime(0, off, .16); o.connect(g).connect(pan); o.start(at); o.stop(off + 1.1); keep(o, () => { g.disconnect(); if (w !== bright) pan.disconnect(); });
    }
  }
  return { master, strike, voices, out };
}
export function createPlayer() {
  let ctx, desk, timer, piece = null, t0 = 0, next = 0; const start = () => { ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); desk = studio(ctx); };
  const player = {
    get piece() { return piece; }, get context() { return ctx; },
    ready() { loudspeaker(true); if (!ctx) start(); player.wake(); return ctx; },
    // after a locked screen an iPhone may say "running" while its clock stands still; only suspend and resume start it again (WebKit bug 202846)
    wake() { if (ctx.state !== 'running') ctx.resume(); const was = ctx.currentTime; setTimeout(() => { if (ctx.state === 'running' && ctx.currentTime === was) ctx.suspend().then(() => ctx.resume()); }, 500); },
    get time() { return piece ? ctx.currentTime - t0 - Math.min(.25, ctx.outputLatency || ctx.baseLatency || 0) : 0; },
    // from, to: seconds of the piece
    play(p, { wait = 0, from = 0, to = Infinity } = {}) { player.stop(); player.ready(); desk.master.gain.setTargetAtTime(p.gain ??= loud(p), ctx.currentTime, .05); piece = p; t0 = ctx.currentTime + .16 + wait - from; next = p.list.findIndex((n) => n.t >= from - .01); if (next < 0) next = p.list.length; const more = () => { const until = ctx.currentTime - t0 + .7; while (piece && next < piece.list.length && piece.list[next].t < Math.min(until, to - .02)) { const n = piece.list[next++]; desk.strike(n, Math.max(ctx.currentTime, t0 + n.t), piece.synth); } }; more(); timer = setInterval(more, 200); },
    stop() { clearInterval(timer); if (ctx) { for (const o of desk.voices) try { o.stop(ctx.currentTime + .05); } catch { } desk.voices.clear(); } piece = null; loudspeaker(false); },
    // the same instrument plays into the memory instead of the loudspeaker: a recording to try the converter with
    async record(p, rate = 44100) { const c = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, Math.ceil((p.length + 1.6) * rate), rate), d = studio(c); d.master.gain.value = loud(p); for (const n of p.list) d.strike(n, .1 + n.t, p.synth); return new Promise((ok, no) => { c.oncomplete = (e) => ok(e.renderedBuffer); c.startRendering()?.catch?.(no); }); },
  };
  return player;
}
