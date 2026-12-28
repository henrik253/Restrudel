// whole_way.mjs — how much of a clip is in the code that a visitor gets? It is no test that runs with
// the others, but a tool to measure score/grid.mjs and codegen/write.mjs together:
//
//   node test/whole_way.mjs [how many songs: 100] [the first one: 1] [code]
//
// The songs come from the generator that also makes the training data. Eight seconds are cut out of
// each, anywhere, and heard as a model hears them (clips.mjs): not quite right, and with a tempo that is
// said only roughly. From these notes our own program writes the code, the engine plays it, and what it
// plays is compared with the song. The first line has the tempo as it was said, the second one that of
// the notes. "lowest tenth" is the average of the clips that came out worst. With the word "code" the
// codes are printed too.
import { writeSong } from '../src/codegen/write.mjs';
import { fitGrid } from '../src/score/grid.mjs';
import { agreement, dice, generated, heard, played, roughly } from './clips.mjs';
import { missing } from './songs.mjs';

if (missing) throw new Error(missing);
const [count = 100, first = 1] = process.argv.slice(2).map(Number).filter(Number.isFinite);
const print = process.argv.includes('code');

const SECONDS = 8;
const ways = {
  'as it was said': ({ said }) => ({ bpm: Math.round(said), start: 0, steps: 16 }),
  'by the notes': ({ events, said }) => fitGrid(events, { said }),
};
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const sorted = (list) => list.filter((x) => x !== null).sort((a, b) => a - b);
const share = (x) => `${(100 * x).toFixed(1)} %`.padStart(8);
const numbers = (list) => {
  const all = sorted(list);
  return `${share(mean(all))}  lowest tenth ${share(mean(all.slice(0, Math.ceil(all.length / 10))))}  worst ${share(all[0])}`;
};

const rows = Object.fromEntries(Object.keys(ways).map((way) => [way, []]));
for (let seed = first; rows['by the notes'].length < count; seed++) {
  const random = dice(7 * seed + 5);
  const bpm = 70 + 105 * random();
  const song = await generated(seed, { bpm, from: random() * (240 / bpm), seconds: SECONDS });
  if (song.length < 2) continue;
  const clip = { events: heard(song, random), said: roughly(bpm) };
  for (const [way, grid] of Object.entries(ways)) {
    const start = performance.now();
    const on = grid(clip);
    const { code, bars } = writeSong(clip.events, on);
    const ms = performance.now() - start;
    const plays = await played(code, bars, on.start);
    const [begins, ends] = [agreement(song, plays), agreement(song, plays, { ends: true })];
    rows[way].push({ seed, begins, ends, letters: code.length, ms });
    if (print) console.log(`song ${seed}, ${way}: ${share(begins)} begin right\n${code}\n`);
  }
}

console.log(`${count} songs, ${SECONDS} s of each`);
for (const [way, all] of Object.entries(rows)) {
  const [letters, ms] = ['letters', 'ms'].map((what) => sorted(all.map((row) => row[what])));
  console.log(`\n${way}`);
  console.log(`  begin right      ${numbers(all.map((row) => row.begins))}`);
  console.log(`  end right too    ${numbers(all.map((row) => row.ends))}`);
  console.log(`  letters          ${Math.round(mean(letters))} on average, at most ${letters.at(-1)}`);
  console.log(`  milliseconds     ${Math.round(ms[ms.length >> 1])} in the middle, at most ${Math.round(ms.at(-1))}`);
}
const [worst] = rows['by the notes'].toSorted((a, b) => a.begins - b.begins);
console.log(`\nthe worst one is song ${worst.seed}`);
