// extract_labels.mjs — Strudel pattern string -> ground-truth note events (JSON).
//
// This is the "Labels (Part A)" half of the data pipeline: evaluate the code,
// queryArc over N cycles, and emit every onset as a timed event in SECONDS,
// using the same evaluation + tempo logic as render_offline.mjs (via
// strudel_eval.mjs) so labels and audio are aligned by construction.
//
// No audio, no browser, deterministic. The Python side (scripts/dataset/)
// maps events to MIDI programs / GM drums and the YourMT3 formats. Both read
// instruments.json for what the name of a sound means.
//
// Usage:
//   node extract_labels.mjs --file song.js [--cycles 8] [--seconds 16] [--out labels.json]
//   node extract_labels.mjs --code 'note("c2 e2").s("sawtooth")' --cycles 4
//
// --seconds is for fast songs, whose 8 cycles may be over after one second: as many
// cycles as fill that time, but at least --cycles. The output says how many it became.
//
// Output JSON:
//   { cps, cpsSource, cycles, duration_s, n_events, n_onsets, events: [
//       { i, t, dur, kind: "pitched"|"drum"|"sample", drum?, pitch?, s?, bank?, n?, gain? } ] }
// `i` is the place of the event in the pattern, of n_onsets in all. render_offline.mjs
// counts in the same way, so its report says which of these events are not in the WAV.
// `drum` is the name of the drum in instruments.json, without its machine.
// "sample" is a sound without a pitch that we know (a drum loop, noise): it is no
// note for a model to find, whatever the song wrote into note().
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { evalStrudel } from './strudel_eval.mjs';
import { noteToMidi } from '@strudel/core';

const { values: args } = parseArgs({
  options: {
    code: { type: 'string' },
    file: { type: 'string' },
    out: { type: 'string' },
    cycles: { type: 'string', default: '8' },
    seconds: { type: 'string', default: '0' }, // at least so much music
    cps: { type: 'string' }, // override the song/default tempo
  },
});

const { drums, synths, recorded } = JSON.parse(readFileSync(new URL('./instruments.json', import.meta.url), 'utf8'));

const has = Object.hasOwn;
const isRecorded = (s) => has(recorded, s) || has(recorded, s.split('_')[0].replace(/\d+$/, '')); // "recorder_tenor_sus", "kalimba3"

/** The drum that a name means, or null: "linndrum_bd" is s("bd").bank("linndrum"). */
function drumOf(s) {
  const last = s.startsWith('gm_') ? s : s.slice(s.lastIndexOf('_') + 1);
  return has(drums, s) ? s : has(drums, last) ? last : null;
}

/** The pitch that superdough plays, as a MIDI number; null for a sound whose pitch nobody knows. */
function toMidiPitch({ note, freq }, s) {
  const synth = has(synths, s);
  if (!synth && !isRecorded(s)) return null;
  if (freq > 0) return Math.round(69 + 12 * Math.log2(freq / 440));
  if (synth ? !note : note === undefined) return s.startsWith('gm_') ? 48 : 36; // no note: it plays a C
  if (typeof note === 'number') return Math.round(note);
  try {
    return noteToMidi(note);
  } catch {
    return null; // "Gm7" is no note: nothing is played
  }
}

const code = args.code ?? readFileSync(args.file, 'utf8');
// What a song loads with samples(...) does not matter here: its own sounds have no pitch that we know.
const { pattern, cps: songCps, cpsSource, voices } = await evalStrudel(code, { samples: () => {} });
const cps = args.cps !== undefined ? Number(args.cps) : songCps;
const cycles = Math.max(Number(args.cycles), Math.ceil(Number(args.seconds) * cps));

const events = [];
const onsets = pattern.queryArc(0, cycles, { _cps: cps }).filter((h) => h.hasOnset());
for (const [i, hap] of onsets.entries()) {
  const v = hap.value ?? {};
  if (typeof v !== 'object') continue; // bare numbers/strings: nothing to voice
  const t = hap.whole.begin.valueOf() / cps;
  const dur = hap.duration.valueOf() / cps;
  const s = v.s ?? v.sound;
  const name = String(s ?? 'triangle').toLowerCase().replace(/:\d+$/, ''); // without a name it is a triangle
  const pitch = toMidiPitch(v, name);
  const drum = drumOf(name);
  const kind = drum ? 'drum' : pitch !== null ? 'pitched' : 'sample';
  const ev = { i, t: +t.toFixed(6), dur: +dur.toFixed(6), kind };
  if (drum) ev.drum = drum;
  if (pitch !== null) ev.pitch = pitch;
  if (s !== undefined) ev.s = String(s);
  if (v.bank !== undefined) ev.bank = String(v.bank);
  if (v.n !== undefined) ev.n = v.n;
  if (v.gain !== undefined) ev.gain = v.gain;
  events.push(ev);
}
events.sort((a, b) => a.t - b.t || (a.pitch ?? 0) - (b.pitch ?? 0));

const result = {
  cps,
  cpsSource: args.cps !== undefined ? 'cli' : cpsSource,
  cycles,
  voices,
  duration_s: +(cycles / cps).toFixed(6),
  n_events: events.length,
  n_onsets: onsets.length,
  events,
};

const json = JSON.stringify(result, null, 1);
if (args.out) {
  writeFileSync(args.out, json);
  console.error(`wrote ${args.out}: ${events.length} events, ${result.duration_s}s @ cps=${cps} (${result.cpsSource})`);
} else {
  console.log(json);
}
