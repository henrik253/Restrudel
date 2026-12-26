// render_offline.mjs — Strudel pattern string -> WAV, no browser (Phase 3 Part B).
//
// SuperDough (Strudel's synth engine) runs on the Web Audio API; here it is
// driven by node-web-audio-api's OfflineAudioContext, so rendering is
// faster-than-realtime and headless. The same pattern string used for label
// extraction (queryArc) is used for audio, so audio and labels cannot drift.
//
// Usage:
//   node render_offline.mjs --file song.js --out song.wav [--cycles 8] [--sr 44100] [--cps 0.5]
//   node render_offline.mjs --code 'note("c3 e3").s("sawtooth")' --out out.wav
//   node render_offline.mjs --file song.js --samples URL,URL    (other sample maps instead of the usual banks)
//   node render_offline.mjs --file song.js --report report.json (which notes are missing in the WAV, and why)
//   node render_offline.mjs --file song.js --cache DIR          (keep the sounds, the next song needs them again)
//
// Ends with 0 when every note is in the WAV, with 3 when some were left out (the
// WAV is written all the same), with 2 when the WAV is silent. Whoever makes
// labels for the WAV has to drop what the report names: a model that is told of a
// note it cannot hear learns the wrong thing (scripts/dataset/preprocess_strudel.py).
//
// Tempo: the song's own setcpm()/setcps() is honored when present (else 0.5
// cps); pass --cps to force one. Evaluation (incl. `$:` voices and
// @strudel/tonal scales) is shared with extract_labels.mjs via strudel_eval.mjs.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';

// SuperDough expects browser globals (AudioContext, GainNode, ...) at import
// time — node-web-audio-api provides them all.
import * as webaudio from 'node-web-audio-api';
Object.assign(globalThis, webaudio);

const { values: args } = parseArgs({
  options: {
    code: { type: 'string' },
    file: { type: 'string' },
    out: { type: 'string', default: 'out.wav' },
    cycles: { type: 'string', default: '8' },
    sr: { type: 'string', default: '44100' },
    ch: { type: 'string', default: '2' }, // 1 = mono mixdown (e.g. training data)
    cps: { type: 'string' }, // force a tempo; default: song's setcpm/setcps, else 0.5
    tail: { type: 'string', default: '2' }, // seconds of release/reverb tail
    samples: { type: 'string' }, // comma-separated sample maps, loaded instead of the usual banks
    report: { type: 'string' }, // JSON: which events are missing in the WAV, and why
    cache: { type: 'string' }, // folder that keeps every sound that was loaded
  },
});

// Browser compat: in browsers, stop() on an already-ended source node is a
// no-op, but node-web-audio-api throws — which sends superdough's
// releaseAudioNode into a start()-twice fallback path that crashes. Make
// stop() idempotent like in the browser.
for (const cls of [webaudio.AudioScheduledSourceNode, webaudio.OscillatorNode, webaudio.AudioBufferSourceNode, webaudio.ConstantSourceNode]) {
  const orig = cls.prototype.stop;
  if (orig) {
    cls.prototype.stop = function (...a) {
      try {
        return orig.apply(this, a);
      } catch {
        /* already stopped/ended */
      }
    };
  }
}

// The sounds come over the internet. A note must not be missing because the line was busy:
// try again, and in the end give up the song, not the note.
const { fetch } = globalThis;
async function download(url) {
  for (let tries = 1; ; tries++) {
    let problem;
    try {
      const answer = await fetch(url);
      if (answer.ok) return Buffer.from(await answer.arrayBuffer());
      problem = answer.status;
    } catch (e) {
      problem = e.cause?.code ?? e.message;
    }
    if (problem === 404) throw new Error(`404 ${url}`); // a list can name a recording that is not there
    if (tries === 3) {
      console.error(`Error: ${problem} ${url}`);
      process.exit(1);
    }
    await pause(2000 * tries);
  }
}
globalThis.fetch = async (address, options) => {
  const url = String(address);
  if (!url.startsWith('http')) return fetch(address, options);
  const copy = args.cache && join(args.cache, createHash('sha256').update(url).digest('hex'));
  if (copy && existsSync(copy)) return new Response(readFileSync(copy));
  const sound = await download(url);
  // @strudel/soundfonts runs the file of an instrument as code. Let it have the file only if that is
  // a mere list: apart from the recordings in quotes no bracket, no equals sign, nothing that acts.
  if (url.includes('/webaudiofontdata/')) {
    const [, list = '('] = sound.toString().split(/=(?={)/);
    if (/[^\w\s{}[\]:,;./-]/.test(list.replace(/'[\w+/=]*'/g, ''))) throw new Error(`not a list of recordings: ${url}`);
  }
  if (copy) {
    mkdirSync(args.cache, { recursive: true });
    writeFileSync(`${copy}.${process.pid}`, sound);
    renameSync(`${copy}.${process.pid}`, copy); // whole or not at all, also when two songs load the same sound
  }
  return new Response(sound);
};

// Some recordings (the recorders of VCSL) describe their format in more than the 16 bytes that are
// needed. Browsers do not mind, this decoder refuses the file: hand over the 16.
const { decodeAudioData } = webaudio.BaseAudioContext.prototype;
webaudio.BaseAudioContext.prototype.decodeAudioData = async function (data, ...rest) {
  const wav = Buffer.from(data);
  const isPcm = wav.toString('latin1', 8, 16) === 'WAVEfmt ' && wav.readUInt16LE(20) === 1;
  const format = isPcm ? wav.readUInt32LE(16) : 16;
  if (format > 16) {
    wav.writeUInt32LE(16, 16);
    data = await new Blob([wav.subarray(0, 36), wav.subarray(20 + format)]).arrayBuffer();
  }
  return decodeAudioData.call(this, data, ...rest);
};

// superdough hands its AudioWorklets (supersaw, pulse, distort, crush, tremolo, ...)
// over as a `data:` address. node-web-audio-api can run them, but it takes only files,
// `http:` and `blob:`; without this, every note that needs one is missing. It also gives
// a worklet the output of the block before instead of silence, so the last block of
// every note would go on for ever as a hum.
const CLEAR_FIRST = `{
  const { registerProcessor } = globalThis;
  globalThis.registerProcessor = (name, Processor) => {
    const { process } = Processor.prototype;
    Processor.prototype.process = function (inputs, outputs, parameters) {
      for (const output of outputs) for (const channel of output) channel.fill(0);
      return process.call(this, inputs, outputs, parameters);
    };
    registerProcessor(name, Processor);
  };
}
`;
const { addModule } = webaudio.AudioWorklet.prototype;
webaudio.AudioWorklet.prototype.addModule = async function (url, options) {
  const code = await (await fetch(url)).text();
  return addModule.call(this, URL.createObjectURL(new Blob([CLEAR_FIRST + code])), options);
};

// The sources of sound that the event being played has connected. None at all: superdough
// left the event out without an error (the sound "~", speed(0)).
let sources = [];
const { connect } = webaudio.AudioNode.prototype;
webaudio.AudioNode.prototype.connect = function (...to) {
  if (this instanceof webaudio.AudioScheduledSourceNode || this instanceof webaudio.AudioWorkletNode) sources.push(this);
  return connect.apply(this, to);
};

// superdough's reverb generator does `window.filterNode = filter` (debug
// leftover) and dspworklet registers a window message listener — without a
// window, every .room() event is silently skipped. Minimal stubs suffice;
// @strudel/core also touches `document` once it sees a window.
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, postMessage() {} };
globalThis.document ??= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };

const {
  aliasBank,
  setAudioContext,
  setMaxPolyphony,
  registerSynthSounds,
  registerZZFXSounds,
  samples,
  superdough,
  loadWorklets,
} = await import('superdough');
const { registerSoundfonts } = await import('@strudel/soundfonts/fontloader.mjs'); // the package itself does not load in Node
const { evalStrudel } = await import('./strudel_eval.mjs');

const code = args.code ?? readFileSync(args.file, 'utf8');
const cycles = Number(args.cycles);
const sampleRate = Number(args.sr);
const channels = Number(args.ch);
const tail = Number(args.tail);

// Evaluate first (shared with extract_labels.mjs): we need the song tempo to
// size the offline context.
const own = []; // what the song says in samples(...)
const { pattern, cps: songCps, cpsSource } = await evalStrudel(code, { samples: (...sounds) => own.push(sounds) });
const cps = args.cps !== undefined ? Number(args.cps) : songCps;
const duration = cycles / cps + tail;

const ctx = new webaudio.OfflineAudioContext(channels, Math.ceil(duration * sampleRate), sampleRate);
setAudioContext(ctx);
// Beyond 128 sounds superdough stops the oldest ones, for the sake of a live
// performance. Here every event is there before the first one is heard, so that
// would silence notes in the middle of a song that has more events than that.
setMaxPolyphony(1_000_000);

await registerSynthSounds();
registerZZFXSounds?.();
try {
  await loadWorklets(); // supersaw, pulse, distort, crush, ...; everything else works without them
} catch (e) {
  console.warn('worklets unavailable, notes that need one will be missing:', e.message);
}
if (args.samples) {
  for (const map of args.samples.split(',')) await samples(map);
} else {
  const banks = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';
  await samples('github:tidalcycles/dirt-samples'); // the names of TidalCycles, many songs use them
  // Then what strudel.cc has loaded when it opens (prebake.mjs in @strudel/repl), in that order:
  // a name that is in two banks sounds as it does there.
  registerSoundfonts(); // gm_piano, gm_synth_bass_1, ...
  for (const bank of ['tidal-drum-machines', 'piano', 'vcsl', 'mridangam']) await samples(`${banks}/${bank}.json`);
  await samples('github:tidalcycles/uzu-drumkit'); // bd, sd, hh, ...
  await aliasBank('https://raw.githubusercontent.com/todepond/samples/main/tidal-drum-machines-alias.json'); // "TR909"
}
for (const sounds of own) {
  try {
    await samples(...sounds);
  } catch (e) {
    console.warn('some sounds of the song itself are gone, its notes with them will be missing:', e.message);
  }
}

// `i` is the place of an event in the pattern. extract_labels.mjs counts in the same way.
const events = pattern
  .queryArc(0, cycles, { _cps: cps })
  .filter((h) => h.hasOnset())
  .map((hap, i) => ({
    i,
    t: hap.whole.begin.valueOf() / cps,
    dur: hap.duration.valueOf() / cps,
    value: hap.value,
    cycle: hap.whole.begin.valueOf(),
    s: hap.value?.s ?? hap.value?.sound, // superdough writes the name of the bank into `s`
    bank: hap.value?.bank,
    missing: null, // or the reason
  }));
console.log(
  `pattern ok: ${events.length} events over ${cycles} cycles (${(duration - tail).toFixed(1)}s + ${tail}s tail) @ cps=${cps} (${args.cps !== undefined ? 'cli' : cpsSource})`,
);

const muted = ({ gain, velocity, postgain, FX = [] }) =>
  [gain, velocity, postgain, ...FX.flatMap((fx) => [fx.gain, fx.velocity])].some((x) => x !== undefined && Number(x) === 0);

// startRendering() waits until the worklets of the notes exist, resume() does not.
const workletsReady = Object.getOwnPropertySymbols(webaudio.AudioWorklet.prototype).find((x) => x.description.endsWith('check-processor-created'));

// In the order of time, as on a stage. A pattern gives one voice after the other, and
// a sound with `cut` would then stop a sound that only comes later.
const waiting = [...events].sort((a, b) => a.t - b.t);
async function playUntil(time) {
  while (waiting[0]?.t < time) {
    const ev = waiting.shift();
    sources = [];
    try {
      await superdough(ev.value, ev.t, ev.dur, cps, ev.cycle);
      if (!sources.length) ev.missing = 'nothing to play';
      else if (muted(ev.value)) ev.missing = 'gain 0';
    } catch (e) {
      ev.missing = e.message;
      for (const node of sources) node.disconnect(); // what is reported as missing must not sound, wherever the error came
    }
  }
  await ctx.audioWorklet[workletsReady]?.();
}

// Second by second. A worklet costs time from the moment it exists until its note ends:
// with all of them there from the start, a song full of supersaws takes many times longer.
// (An effect such as distort even costs time until the song ends. In a browser its input
// is empty after the note, here it only gets zeros and waits for more.)
await playUntil(1);
for (let second = 1; second < duration; second++) {
  ctx
    .suspend(second - 0.1)
    .then(() => playUntil(second + 1))
    .then(() => ctx.resume());
}
await new Promise((done) => setTimeout(done, 200)); // a pause that is registered after the start ends the program
const buf = await ctx.startRendering();

// interleave + 16-bit PCM WAV, normalizing if the mix clips
const nCh = buf.numberOfChannels;
const n = buf.length;
const step = Math.round(sampleRate / 100);
const loudest = new Float32Array(Math.ceil(n / step)); // of every 10 ms, all channels together
for (let ch = 0; ch < nCh; ch++) {
  const data = buf.getChannelData(ch);
  for (let i = 0; i < n; i++) loudest[Math.floor(i / step)] = Math.max(loudest[Math.floor(i / step)], Math.abs(data[i]));
}
const peak = loudest.reduce((a, b) => Math.max(a, b), 0);

// A note can be silent without any error: an empty recording, a filter that lets nothing
// through, a tone above half the sample rate. It is seen here when nothing else sounds
// at the same time (below -80 dB from its start to its end).
for (const ev of events) {
  if (ev.missing) continue;
  const heard = loudest.subarray(Math.floor(ev.t * 100), Math.ceil((ev.t + Math.max(ev.dur, 0.25)) * 100));
  if (heard.every((x) => x < 1e-4)) ev.missing = 'silent';
}
const gain = peak > 1 ? 0.95 / peak : 1;
const pcm = new Int16Array(n * nCh);
for (let ch = 0; ch < nCh; ch++) {
  const data = buf.getChannelData(ch);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, data[i] * gain));
    pcm[i * nCh + ch] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
}
const dataBytes = pcm.length * 2;
const header = Buffer.alloc(44);
header.write('RIFF', 0);
header.writeUInt32LE(36 + dataBytes, 4);
header.write('WAVE', 8);
header.write('fmt ', 12);
header.writeUInt32LE(16, 16);
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(nCh, 22);
header.writeUInt32LE(sampleRate, 24);
header.writeUInt32LE(sampleRate * nCh * 2, 28);
header.writeUInt16LE(nCh * 2, 32);
header.writeUInt16LE(16, 34);
header.write('data', 36);
header.writeUInt32LE(dataBytes, 40);
writeFileSync(args.out, Buffer.concat([header, Buffer.from(pcm.buffer)]));

console.log(
  `wrote ${args.out}: ${duration.toFixed(1)}s, ${sampleRate} Hz, ${nCh}ch, peak ${peak.toFixed(3)}${gain !== 1 ? ` (normalized x${gain.toFixed(2)})` : ''}`,
);

const missing = events.filter((ev) => ev.missing);
if (args.report) {
  const left_out = missing.map(({ i, t, s, bank, missing: why }) => ({ i, t: +t.toFixed(6), s, bank, why }));
  writeFileSync(args.report, JSON.stringify({ cps, cycles, events: events.length, left_out }, null, 1));
}
if (peak === 0) {
  console.error('WARNING: rendered audio is silent!');
  process.exit(2);
}
if (missing.length) {
  const count = {};
  for (const { s, bank, missing: why } of missing) {
    const name = `${[bank, s ?? 'no sound name'].filter(Boolean).join(' ')} (${why})`;
    count[name] = (count[name] ?? 0) + 1;
  }
  const names = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([name, k]) => `${k}x ${name}`);
  console.error(`WARNING: ${missing.length} of ${events.length} notes are missing: ${names.join(', ')}`);
  process.exit(3);
}
process.exit(0); // the thread of the worklets would keep the program alive
