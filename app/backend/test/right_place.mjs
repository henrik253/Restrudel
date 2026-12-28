// right_place.mjs — do the notes of a clip land on the right steps? It is no test that runs with the
// others, but a tool to measure score/grid.mjs on many clips:
//
//   node test/right_place.mjs [clips of each kind: 300] [seconds: 8] [tremble in ms: 10]
//
// Every clip begins anywhere in its song, has a tempo between 70 and 175, and says it as roughly as the
// GPU part does. "before" is how it was until December 2026: that tempo as a whole number, second 0 is
// the first beat, sixteen steps.
import { fitGrid, stepOf } from '../src/score/grid.mjs';
import { clip, dice, inPlace, SONGS } from './clips.mjs';

const [count = 300, seconds = 8, ms = 10] = process.argv.slice(2).map(Number);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const share = (x) => `${(100 * x).toFixed(1)} %`.padStart(8);

const before = ({ said }) => ({ bpm: Math.round(said), start: 0, steps: 16 });
const now = ({ events, said }) => fitGrid(events, { said });

console.log(`${count} clips of ${seconds} s of each kind, notes tremble by ${ms} ms\n`);
console.log('song       grid    in the right place   whole clip right   worst clip   within 50 ms   tempo is off by');
let worse = 0;
for (const [kind, song] of Object.entries(SONGS)) {
  const averages = [before, now].map((way) => {
    const random = dice(1);
    const [places, times, tempos] = [[], [], []];
    while (places.length < count) {
      const one = clip(song, random, { seconds, wobble: ms / 1000 });
      if (one.events.length < 2) continue;
      const grid = way(one);
      const steps = one.events.map(({ onset }) => stepOf(grid, onset));
      places.push(inPlace(steps, grid, one));
      times.push(
        mean(
          steps.map((step, i) => {
            const second = (240 * step) / grid.steps / grid.bpm + grid.start;
            return Number(Math.abs(second - one.notes[i].at) <= 0.05);
          }),
        ),
      );
      tempos.push(Math.min(...[1, 2, 1.5, 4 / 3].map((reading) => Math.abs(grid.bpm / reading / one.bpm - 1))));
    }
    const whole = mean(places.map((x) => Number(x === 1)));
    console.log(
      `${(way === before ? kind : '').padEnd(10)} ${way.name.padEnd(8)}${share(mean(places))}             ${share(whole)}         ${share(Math.min(...places))}     ${share(mean(times))}       ${share(mean(tempos))}`,
    );
    return mean(places);
  });
  worse += averages[1] < averages[0];
}
console.log(`\nkinds of songs that have become worse: ${worse}`);
process.exitCode = worse ? 1 : 0;
