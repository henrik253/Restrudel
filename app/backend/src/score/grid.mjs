// grid.mjs — on which steps does a song stand? How fast it is, and when its first beat begins.
//
// The notes say that better than anybody else. The GPU part can only name a few tempos
// (1875 / whole number: 117.2 or 125, and nothing between), sometimes it counts every
// second or third beat, and a visitor cuts a clip anywhere, so its second 0 is no beat.
// Written on such a grid, three of ten notes land on a wrong step.
//
// So the tempo that was said is only where the search begins. Turn the time around a circle,
// once for every step: when the tempo is right, all notes stand at one place of the circle.
// The tempo that brings them closest together wins (search), and a straight line through
// "the k-th step is at second t" says it exactly (straightened).
//
// Which step is a beat is a guess from the drums and the low notes. In real songs it is right
// in 95 of 100 clips. Which beat is the first of the bar is not guessed: 56 of 100 were right.
//
// Pure: no engine, no files. test/right_place.mjs measures it on many songs.

/** Steps in a beat: sixteenths, or the thirds of a shuffle. When both fit, it is the first. */
const SPLITS = [4, 3];
/** The same twice as fine, for rolls and quick runs: 5 of 100 clips of real songs need them. */
const FINE = [8, 6];
/** When the notes do not fit the beat that was said: maybe only every second or third one was counted, or three as four. */
const READINGS = [2, 3 / 2, 4 / 3, 3, 3 / 4, 2 / 3];
const SLOWEST = 60; // such another beat lies between these two
const FASTEST = 185;

const REACH = 0.02; // seconds: a beat is so much longer or shorter than the GPU part says, at most. It counts in 32 ms
const NEAR = 0.01; // … and rather less than this
const TREMBLE = 0.015; // seconds: how far a note may be from its step, when it is on the right one
const LOST = 0.05; // seconds: from here on a note is simply wrong, however far away it is

const best = (list) => list.reduce((a, b) => (b.cost < a.cost ? b : a));

/** At which moments notes begin, and how many. A model that listens counts in hundredths of a second, so they are few. */
function onsetsOf(events) {
  const found = new Map();
  for (const { onset } of events) found.set(onset, (found.get(onset) ?? 0) + 1);
  return [...found].map(([at, notes]) => ({ at, notes })).sort((a, b) => a.at - b.at);
}

/**
 * How well the notes agree on steps of a length, for many lengths: {step, start, clear}. `clear` goes from 0 (the notes
 * are anywhere) to 1, and `start` is where these steps begin.
 * @param {number} slow the first length, in steps a second
 * @param {number} more by so many steps a second every length differs from the one before
 */
function agreements(onsets, slow, more, count) {
  // The place of every note on the circle, and how far it moves from one length to the next: no sine for each of them.
  const round = 2 * Math.PI;
  const x = Float64Array.from(onsets, ({ at }) => Math.cos(round * slow * at));
  const y = Float64Array.from(onsets, ({ at }) => Math.sin(round * slow * at));
  const alongX = Float64Array.from(onsets, ({ at }) => Math.cos(round * more * at));
  const alongY = Float64Array.from(onsets, ({ at }) => Math.sin(round * more * at));
  const notes = Float64Array.from(onsets, (onset) => onset.notes);
  const all = notes.reduce((a, b) => a + b, 0);
  return Array.from({ length: count }, (_, i) => {
    let sumX = 0;
    let sumY = 0;
    for (let k = 0; k < x.length; k++) {
      sumX += notes[k] * x[k];
      sumY += notes[k] * y[k];
      const next = x[k] * alongX[k] - y[k] * alongY[k];
      y[k] = x[k] * alongY[k] + y[k] * alongX[k];
      x[k] = next;
    }
    const step = 1 / (slow + i * more);
    return { step, start: (Math.atan2(sumY, sumX) / round) * step, clear: Math.hypot(sumX, sumY) / all };
  });
}
const agreement = (onsets, step) => agreements(onsets, 1 / step, 0, 1)[0];

/**
 * The straight line through all notes that stand near a step. `moves` false: the length of a step is given, and only its
 * beginning is searched. `loose` is how wrong the length can be without anybody seeing it in the notes, as a share of it.
 */
function straightened(onsets, { step, start, ...grid }, moves = true) {
  let loose = Infinity;
  for (let round = 0; round < 6; round++) {
    let [all, sumK, sumAt, sumKK, sumKAt, sumAtAt] = [0, 0, 0, 0, 0, 0];
    for (const { at, notes } of onsets) {
      const k = Math.round((at - start) / step);
      if (Math.abs(at - start - k * step) > step / 4) continue;
      all += notes;
      sumK += notes * k;
      sumAt += notes * at;
      sumKK += notes * k * k;
      sumKAt += notes * k * at;
      sumAtAt += notes * at * at;
    }
    if (!all) break;
    const before = [step, start];
    const wide = sumKK - sumK ** 2 / all;
    const along = sumKAt - (sumK * sumAt) / all;
    if (moves && wide > 0 && along > 0) step = along / wide;
    start = (sumAt - step * sumK) / all;
    const off = sumAtAt - sumAt ** 2 / all - 2 * step * along + step ** 2 * wide; // squares of what is left
    if (wide > 0) loose = Math.max(0.005, Math.sqrt(Math.max(0, off) / all)) / Math.sqrt(wide) / step;
    if (before[0] === step && before[1] === start) break;
  }
  return { ...grid, step, start, loose };
}

/** What it costs that the notes are not where this grid has its steps. A tremble costs little, a note between two steps 5. */
function misfit(onsets, { step, start }) {
  let cost = 0;
  for (const { at, notes } of onsets) {
    const off = Math.abs(at - start - Math.round((at - start) / step) * step);
    cost += (notes * Math.min(off, LOST) ** 2) / (2 * TREMBLE ** 2);
  }
  return cost;
}

/** The best grid with a beat of about so many seconds. `reach`: so much longer or shorter it may be. */
function search(onsets, beat, reach, split) {
  const seconds = Math.max(1, onsets.at(-1).at - onsets[0].at);
  const all = onsets.reduce((sum, { notes }) => sum + notes, 0);
  const slow = split / (beat + reach); // steps in a second
  const fast = split / (beat - reach);
  // So close to each other that no peak falls between two of them. An even number: the one in the middle was said.
  const tries = 2 * Math.ceil((fast - slow) * seconds * 3);
  /** What it costs that this beat is not the one that was said. When few notes leave a choice, the nearest one wins. */
  const away = ({ step }) => ((step * split - beat) / ((reach * NEAR) / REACH)) ** 2 / 2;
  /** What misfit() will say, roughly. */
  const guess = ({ step, clear }) => all * (1 - clear) * (step / (2 * Math.PI * TREMBLE)) ** 2;
  return best(
    agreements(onsets, slow, (fast - slow) / tries, tries + 1)
      .filter(({ clear }, i, list) => clear >= (list[i - 1]?.clear ?? 0) && clear >= (list[i + 1]?.clear ?? 0))
      .map((peak) => ({ ...peak, cost: guess(peak) + away(peak) }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 5)
      .map((peak) => {
        const grid = straightened(onsets, { ...peak, split });
        return { ...grid, cost: misfit(onsets, grid) + away(grid) };
      }),
  );
}

/** Thirds only when they fit clearly better, and fine steps only when many notes stand between the others … */
const forThirds = (notes) => 4 + 0.03 * notes;
const forFine = (notes) => 6 + 0.15 * notes;
/** … and really on the fine ones. Free playing is always nearer to them, so what does not fit counts more than twice. */
const STRICT = 2.5;
/** Another beat only when the one that was said does not fit. */
const forAnotherBeat = (notes) => 8 + 0.5 * notes;

/** The tempo as somebody would write it: a whole number when the notes allow it, else with one digit behind the point. */
function rounded(bpm, loose) {
  const whole = Math.round(bpm);
  return Math.abs(whole - bpm) <= Math.max(0.05, 3 * loose * bpm) ? whole : Math.round(10 * bpm) / 10;
}

const BASS_DRUM = [35, 36];
const SNARE = [38, 39, 40];
const LOW = 50; // a note below d3 belongs to a bass

/** How much what begins at one moment sounds like a beat. A chord is a little more than a note, and not four of them. */
function weight(notes) {
  const drums = notes.filter((e) => e.channel === 'drums').map((e) => e.pitch);
  const tones = notes.filter((e) => e.channel !== 'drums').map((e) => e.pitch);
  return (
    (drums.some((drum) => BASS_DRUM.includes(drum)) ? 3 : 0) +
    (drums.some((drum) => SNARE.includes(drum)) ? 2 : 0) +
    (drums.some((drum) => ![...BASS_DRUM, ...SNARE].includes(drum)) ? 0.5 : 0) +
    Math.sqrt(tones.length) +
    (tones.some((tone) => tone < LOW) ? 1 : 0)
  );
}

/** The last beat before the first note, or the one on which it stands: there the song begins. */
function firstBeat(events, { step, start, split }) {
  const steps = new Map();
  for (const event of events) {
    const k = Math.round((event.onset - start) / step);
    if (steps.has(k)) steps.get(k).push(event);
    else steps.set(k, [event]);
  }
  const place = (k) => ((k % split) + split) % split;
  const weights = Array(split).fill(0);
  for (const [k, notes] of steps) weights[place(k)] += weight(notes);
  const beat = weights.indexOf(Math.max(...weights));
  const first = Math.min(...steps.keys());
  return start + step * (first - place(first - beat));
}

/**
 * The grid on which a song is written.
 *
 * @param {import('../events.mjs').NoteEvent[]} events
 * @param {object} tempo
 * @param {number} [tempo.said] beats a minute, as somebody else has heard them
 * @param {boolean} [tempo.fixed] the visitor has typed it, so it stays what it is
 * @returns {{bpm: number, start: number, steps: number, clear: number}}
 *   `start`: the second of the clip in which the song begins, on a beat. Before 0 when the clip begins between two beats;
 *   `steps`: in a bar of four beats, 16 or 12, or twice as many;
 *   `clear`: how well the notes agree on this grid, 0 to 1. Free playing has none: then it is under 0.5, and the notes
 *   are only as near to their steps as they can be
 */
export function fitGrid(events, { said, fixed = false } = {}) {
  const bpm = said > 0 ? said : 120;
  if (!events?.length) return { bpm: fixed ? bpm : Math.round(bpm), start: 0, steps: 16, clear: 0 };
  const onsets = onsetsOf(events);
  const beat = 60 / bpm;
  const count = events.length;

  /** The best grid for a beat of so many seconds, in one of these splits. */
  const tried = (splits, seconds, more = 0) =>
    splits.map((split) => {
      const found = fixed
        ? straightened(onsets, { ...agreement(onsets, seconds / split), split }, false)
        : search(onsets, seconds, (Math.min(REACH, beat / 5) * seconds) / beat, split);
      const cost = fixed ? misfit(onsets, found) : found.cost;
      const price = (split % 3 ? 0 : forThirds(count)) + (split > 4 ? forFine(count) : 0) + more;
      return { ...found, cost: (split > 4 ? STRICT : 1) * cost + price };
    });
  let grid = best(tried(SPLITS, beat));
  // Fine steps are the same as twice the tempo: they are for songs that would be too fast then. And a note between two
  // of the usual steps must be wrong enough to be heard.
  const fine = fixed || 2 * bpm > FASTEST ? FINE.filter((split) => beat / split > LOST) : [];
  if (grid.cost > forFine(count)) grid = best([grid, ...tried(fine, beat)]);
  const price = forAnotherBeat(count);
  if (!fixed && grid.cost > price) {
    const others = READINGS.filter((reading) => bpm * reading >= SLOWEST && bpm * reading <= FASTEST);
    grid = best([grid, ...others.flatMap((reading) => tried(SPLITS, beat / reading, price))]);
  }

  const tempo = fixed ? bpm : rounded(60 / (grid.step * grid.split), grid.loose);
  grid = straightened(onsets, { ...grid, step: 60 / tempo / grid.split }, false);
  return {
    bpm: tempo,
    start: firstBeat(events, grid),
    steps: 4 * grid.split,
    clear: agreement(onsets, grid.step).clear,
  };
}

/** The grid of a code that is there already. Until December 2026 every code began with its clip, in sixteenths. */
export const gridOf = ({ tempoBpm, offsetSec = 0, stepsPerBar = 16 }) => ({
  bpm: tempoBpm,
  start: offsetSec,
  steps: stepsPerBar,
});

/** What the notes have made of the tempo that was said, in one word for the numbers (npm run stats). */
export function verdict(bpm, { said, fixed }) {
  if (fixed) return 'typed';
  const off = Math.abs(bpm / said - 1);
  return off < 0.005 ? 'as_said' : off < 0.05 ? 'corrected' : 'another_beat';
}

/** On which step of the song a note begins, from 0 on. */
export const stepOf = ({ bpm, start, steps }, second) =>
  Math.max(0, Math.round(((second - start) * bpm * steps) / 240));
