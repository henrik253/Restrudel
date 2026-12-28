// clips.mjs — made songs of which everything is known, and clips of them as they arrive here:
// cut anywhere, every note a little too early or too late, and a tempo that the GPU part has
// only heard roughly. For the tests and the tools that measure. Not a test itself.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { drumFor } from '../src/codegen/sounds.mjs';
import { findDataGenDir, hear } from './helpers.mjs';

/** The same numbers for the same seed, every time. */
export const dice = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
/** Most of them near 0, two of three between -1 and 1. */
const tremble = (random) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

const [KICK, SNARE, HAT] = [36, 38, 42];
const drum = (beat, ...pitches) => pitches.map((pitch) => ({ beat, pitch, channel: 'drums' }));
const tone = (beat, ...pitches) => pitches.map((pitch) => ({ beat, pitch, channel: 'pitched' }));
const beats = (count, notes) => Array.from({ length: count }, (_, beat) => notes(beat)).flat();
/** A melody whose notes are so many beats long, one of them after the other. */
function melody(count, random, lengths, from = 60) {
  const notes = [];
  for (let beat = 0; beat < count; beat += lengths[Math.floor(random() * lengths.length)]) {
    notes.push(...tone(beat, from + Math.floor(random() * 24)));
  }
  return notes;
}

/** 64 beats of each kind of song. */
export const SONGS = {
  house: () =>
    beats(64, (beat) => [
      ...drum(beat, KICK),
      ...(beat % 2 ? drum(beat, SNARE) : []),
      ...drum(beat + 0.5, HAT),
      ...tone(beat + [0, 0.75, 0.25, 0][beat % 4], 33 + (beat % 4) * 2),
      ...(beat % 4 === 0 ? [0, 1.5, 3].flatMap((later) => tone(beat + later, 60, 63, 67)) : []),
    ]),
  melody: (random) => melody(64, random, [0.25, 0.5, 0.5, 0.5, 1, 0.75]),
  arpeggio: () =>
    beats(64, (beat) =>
      [0, 1, 2, 3].flatMap((i) => tone(beat + i / 4, 48 + [0, 3, 7, 12, 15, 12, 7, 3][(4 * beat + i) % 8])),
    ),
  shuffle: () =>
    beats(64, (beat) => [
      ...drum(beat, HAT, beat % 2 ? SNARE : KICK),
      ...drum(beat + 2 / 3, HAT),
      ...[beat, beat + 2 / 3].flatMap((at) => tone(at, 40 + [0, 4, 7, 9][beat % 4])),
    ]),
  // a beat with hats twice as fast as sixteenths in it, and a snare that rolls at the end of the bar
  rolls: () =>
    beats(64, (beat) => [
      ...drum(beat, beat % 2 ? SNARE : KICK),
      ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => (beat % 4 === 2 || i % 2 === 0 ? drum(beat + i / 8, HAT) : [])),
      ...(beat % 4 === 3 ? [5, 6, 7].flatMap((i) => drum(beat + i / 8, SNARE)) : []),
      ...tone(beat, 33 + (beat % 4) * 2),
    ]),
  waltz: (random) => [
    ...beats(64, (beat) => (beat % 3 ? tone(beat, 55, 59, 62) : tone(beat, 40 + (beat % 4)))),
    ...melody(64, random, [0.5, 1, 1, 2], 72),
  ],
  // a chord in every bar, and sometimes a note between two of them
  sparse: (random) =>
    beats(64, (beat) =>
      beat % 4
        ? []
        : [
            ...tone(beat, 50, 53, 57),
            ...(random() < 0.7 ? tone(beat + Math.floor(1 + 15 * random()) / 4, 72 + Math.floor(12 * random())) : []),
          ],
    ),
  // five or six notes in ten seconds
  few: (random) => melody(64, random, [1.5, 2, 2.25, 3, 3.5, 4]),
};

/** What the GPU part calls this tempo: its beats are whole numbers of 32 ms. */
export const roughly = (bpm) => 1875 / Math.round(1875 / bpm);

/**
 * `seconds` of a song, cut anywhere.
 * @returns {{events: object[], notes: object[], bpm: number, said: number}} `notes` are the same as `events`, with
 *   `beat` and `at`: the place in the song, and the second of the clip in which they really begin
 */
export function clip(
  song,
  random,
  { bpm = 70 + 105 * random(), from = 4 * random(), seconds = 8, wobble = 0.01 } = {},
) {
  const notes = song(random)
    .map((note) => ({ ...note, at: ((note.beat - from) * 60) / bpm }))
    .filter(({ at }) => at >= 0 && at < seconds)
    .sort((a, b) => a.at - b.at || a.pitch - b.pitch);
  const events = notes.map(({ at, pitch, channel }) => ({
    onset: Math.max(0, Math.round(100 * (at + wobble * tremble(random))) / 100),
    duration: 0.1,
    pitch,
    velocity: 96,
    channel,
  }));
  return { events, notes, bpm, said: roughly(bpm) };
}

/** Another beat of the same song: twice as fast, or three notes counted as four. */
const READINGS = [1, 2, 1 / 2, 3, 3 / 2, 2 / 3, 4 / 3, 3 / 4];

/** Which share of the notes of a clip keeps its distance to the others, when they stand on these steps of a grid? */
export function inPlace(steps, grid, { notes, bpm }) {
  const reading = READINGS.reduce((a, b) => (Math.abs(b - grid.bpm / bpm) < Math.abs(a - grid.bpm / bpm) ? b : a));
  const moved = new Map();
  steps.forEach((step, i) => {
    const by = Math.round(200 * ((4 * step) / grid.steps / reading - notes[i].beat));
    moved.set(by, (moved.get(by) ?? 0) + 1);
  });
  return Math.max(...moved.values()) / notes.length;
}

const DRUMS = {
  bd: 36,
  sd: 38,
  hh: 42,
  oh: 46,
  cp: 39,
  rim: 37,
  lt: 41,
  mt: 45,
  ht: 48,
  cr: 49,
  rd: 51,
  cb: 56,
  tb: 54,
  sh: 70,
};
const PROGRAMS = [38, 81, 89, 0, 24, 48]; // bass, saw, pad, piano, guitar, strings: one for each voice
const earlier = (a, b) => a.onset - b.onset || a.pitch - b.pitch;
const number = (fraction) => fraction.split('/').reduce((above, below) => above / below);

let generator;
/** A song of the generator that also makes the training data: the notes that begin in `seconds` seconds of it, until its end. */
export async function generated(seed, { bpm, from = 0, seconds }) {
  generator ??= await import(pathToFileURL(join(findDataGenDir(), 'generate.mjs')).href);
  const bar = 240 / bpm; // seconds
  const { notes } = await hear(generator.generateSong(seed).code, Math.ceil((from + seconds) / bar));
  return notes
    .map(({ begin, end, pitch, sound, voice }) => ({
      onset: bar * number(begin) - from,
      duration: Math.min(bar * number(end) - from, seconds) - (bar * number(begin) - from),
      velocity: 90,
      ...(pitch === null && DRUMS[sound]
        ? { pitch: DRUMS[sound], channel: 'drums' }
        : {
            pitch: Math.min(95, Math.max(24, Math.round(pitch ?? 48))),
            channel: 'pitched',
            program: PROGRAMS[(voice - 1) % PROGRAMS.length],
          }),
    }))
    .filter(({ onset }) => onset >= 0 && onset < seconds)
    .sort(earlier);
}

/** `notes` as a model hears them: every beginning wrong by about `on` seconds, every end by about `off`. */
export function heard(notes, random, { on = 0.01, off = 0.03 } = {}) {
  const near = (second, wobble) => Math.max(0, Math.round(100 * (second + wobble * tremble(random))) / 100);
  return notes
    .map((note) => {
      const onset = near(note.onset, on);
      return { ...note, onset, duration: Math.max(0.01, near(note.onset + note.duration, off) - onset) };
    })
    .sort(earlier);
}

/** What a code of `bars` bars plays, in the seconds of the clip it was made from: it begins at `start`. */
export async function played(code, bars, start = 0) {
  const { cps, notes } = await hear(code, bars);
  return notes.map(({ begin, end, pitch, sound, controls }) => ({
    onset: number(begin) / cps + start,
    duration: ((number(end) - number(begin)) / cps) * (controls.clip ?? 1),
    ...(pitch === null ? { channel: 'drums', pitch: sound } : { channel: 'pitched', pitch }),
  }));
}

/**
 * How well do two lists of notes agree, from 0 to 1 (the F1 score)? A note is found when the other list has its
 * pitch or drum within 50 ms. With `ends` its end has to be right too, within 50 ms or a fifth of its length, and
 * drums do not count: they have no length. What the clip has cut off may sound longer. Null without a note.
 */
export function agreement(clip, code, { ends = false } = {}) {
  const last = Math.max(...clip.map((note) => note.onset + note.duration)) - 0.1;
  // The same tone of two instruments at the same time is one.
  const tones = (notes) => {
    const all = new Map();
    for (const { channel, pitch, onset, duration } of notes) {
      if (ends && channel === 'drums') continue;
      const name = channel === 'drums' && typeof pitch === 'number' ? drumFor(pitch) : `${pitch}`;
      const key = `${name} ${onset.toFixed(2)}`;
      all.set(key, { name, onset, end: Math.max(onset + duration, all.get(key)?.end ?? 0) });
    }
    return [...all.values()];
  };
  const [there, here] = [tones(clip), tones(code)];
  if (!there.length && !here.length) return null;
  const total = there.length + here.length;
  const right = (a, b) =>
    a.name === b.name &&
    Math.abs(a.onset - b.onset) <= 0.05 &&
    (!ends || Math.abs(a.end - b.end) <= Math.max(0.05, (a.end - a.onset) / 5) || Math.min(a.end, b.end) >= last);
  let found = 0;
  for (const note of there) {
    const i = here.findIndex((other) => right(note, other));
    if (i < 0) continue;
    here.splice(i, 1);
    found++;
  }
  return (2 * found) / total;
}
