// many_songs.mjs — the comparison on many songs. It is no test that runs with the others,
// because it takes its time (2 s for a song, more on a small machine):
//
//   node test/many_songs.mjs [how many: 200] [the first one: 1]
//
// The songs come from the generator that also makes the training data. Ten seconds of each
// go through our own writer, as if they had been heard in a recording. Then an AI is played:
// once it only writes the song in other words, once it also changes one thing in it. The
// first must be "the same", the second must not. Exit code 1 when one of them was wrong.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { writeSong } from '../src/codegen/write.mjs';
import { fitGrid } from '../src/score/grid.mjs';
import { compareNotes, twoRounds } from '../src/score/notes.mjs';
import { dice } from './clips.mjs';
import { BAR, change, DAMAGE, rewritten, voicesOf } from './damage.mjs';
import { findDataGenDir, hear } from './helpers.mjs';
import { missing } from './songs.mjs';

if (missing) throw new Error(missing);
const { generateSong } = await import(pathToFileURL(join(findDataGenDir(), 'generate.mjs')).href);
const [count = 200, first = 1] = process.argv.slice(2).map(Number);

const SECONDS = 10;
const DRUMS = { bd: 36, sd: 38, hh: 42, oh: 46, cp: 39, rim: 37, lt: 41, mt: 45, ht: 48, cr: 49, rd: 51, cb: 56, tb: 54, sh: 70 };
const PROGRAMS = [38, 81, 89, 0, 24, 48]; // bass, saw, pad, piano, guitar, strings

/** What a model would have heard in the first seconds of a song. */
async function heard(code, bpm) {
  const bar = 240 / bpm; // seconds
  const { notes } = await hear(code, Math.ceil(SECONDS / bar));
  const at = (time) => bar * time.split('/').reduce((above, below) => above / below);
  return notes.map((note) => ({
    onset: at(note.begin),
    duration: at(note.end) - at(note.begin),
    velocity: 90,
    ...(note.pitch === null && DRUMS[note.sound]
      ? { pitch: DRUMS[note.sound], channel: 'drums' }
      : { pitch: Math.min(95, Math.max(24, Math.round(note.pitch ?? 48))), channel: 'pitched', program: PROGRAMS[(note.voice - 1) % 6] }),
  })).filter(({ onset }) => onset < SECONDS).sort((a, b) => a.onset - b.onset || a.pitch - b.pitch);
}

/** What can happen to a whole voice, or to all of them. */
const WHOLE = {
  'another tempo': ({ code }) => code.replace(/\d+/, (bpm) => Number(bpm) + 1),
  'a voice is gone': ({ code }, voice) => code.split('\n\n').length > 2 && code.split('\n\n').toSpliced(voice, 1).join('\n\n'),
  'a voice is there twice': ({ code }, voice) => code.split('\n\n').toSpliced(voice, 0, code.split('\n\n')[voice]).join('\n\n'),
  'a voice has a bar more': (song, voice) => song.bars > 1 && change(song, voice, () => {}, 1),
  'a voice plays its first bar once more': (song, voice) => {
    const { notes } = voicesOf(song)[voice - 1];
    const bar = (i) => notes.filter(({ at }) => Math.floor(at / BAR) === i).map((note) => ({ ...note, at: note.at - i * BAR }));
    const bars = Array.from({ length: song.bars }, (_, i) => JSON.stringify(bar(i)));
    if (new Set(bars).size === 1) return false; // it would be the same song
    return change(song, voice, (it) => { it.notes.push(...bar(0).map((note) => ({ ...note, at: note.at + song.bars * BAR }))); }, 1);
  },
};

/** One thing that is wrong, at a place that nobody has chosen: [what, code]. */
function damaged(song, random) {
  const pick = (all) => all[Math.floor(random() * all.length)];
  const voices = voicesOf(song);
  for (;;) {
    const what = pick([...Object.keys(DAMAGE), ...Object.keys(WHOLE)]);
    const voice = 1 + Math.floor(random() * voices.length);
    const { name, notes } = voices[voice - 1];
    const [how, , only = name] = DAMAGE[what] ?? [];
    let other;
    if (!how) other = WHOLE[what](song, voice);
    else if (only === name) {
      const bar = 1 + Math.floor(pick(notes).at / BAR);
      other = change(song, voice, (it) => how(it, bar, song.bars));
    }
    if (other && other !== song.code) return [what, other];
  }
}

const sum = { songs: 0, empty: 0, notes: 0, voices: 0, bars: 0 };
const found = {}; // what was damaged -> [so often found, so often tried]
const wrong = [];
const start = performance.now();
for (let seed = first; sum.songs < count; seed++) {
  const random = dice(seed);
  const tempoBpm = 60 + Math.floor(random() * 121);
  const events = await heard(generateSong(seed).code, tempoBpm);
  if (!events.length) {
    sum.empty++;
    continue;
  }
  const { code, bars, voices } = writeSong(events, fitGrid(events, { said: tempoBpm }));
  const song = { code, bars, plays: await hear(code, twoRounds(bars)) };
  const against = async (other) => compareNotes(song.plays, await hear(other, twoRounds(bars)), { bars });

  const words = rewritten(song, random);
  const harmless = await against(words);
  if (!harmless.same) wrong.push(`song ${seed}, a false alarm: ${harmless.lines.join('; ')}\n${code}\n--\n${words}`);

  const [what, other] = damaged(song, random);
  const { same } = await against(other);
  found[what] ??= [0, 0];
  found[what][0] += !same;
  found[what][1]++;
  if (same) wrong.push(`song ${seed}, not found: ${what}\n${code}\n--\n${other}`);

  sum.songs++;
  sum.notes += song.plays.notes.filter(({ begin }) => begin.split('/').reduce((above, below) => above / below) < bars).length;
  sum.voices += voices.length;
  sum.bars += bars;
  if (sum.songs % 20 === 0) console.log(`${sum.songs} songs, ${wrong.length} wrong, ${((performance.now() - start) / 1000 / sum.songs).toFixed(1)} s each`);
}

console.log(`${sum.songs} songs of ${SECONDS} s (${sum.empty} more had no note), ${sum.notes} notes, ${sum.voices} voices, ${sum.bars} bars`);
console.log(`written in other words: ${sum.songs}, false alarms: ${wrong.filter((line) => line.includes('false alarm')).length}`);
const all = Object.values(found).reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
console.log(`one thing changed: ${all[1]}, found: ${all[0]}`);
for (const [what, [n, of]] of Object.entries(found).sort()) console.log(`  ${what}: ${n} of ${of}`);
for (const line of wrong) console.log(`\nWRONG: ${line}`);
process.exitCode = wrong.length ? 1 : 0;
