// grid.test.mjs — how fast is a song, and where does it begin? Its notes say it (score/grid.mjs).
// right_place.mjs measures the same on hundreds of clips.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fitGrid, gridOf, stepOf, verdict } from '../src/score/grid.mjs';
import { clip, dice, inPlace, roughly, SONGS } from './clips.mjs';

const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a} is not ${b}`);
const between = (x, a, b) => assert.ok(x >= a && x <= b, `${x} is not between ${a} and ${b}`);
const kicks = (seconds, first = 0, count = 16) =>
  Array.from({ length: count }, (_, i) => ({
    onset: first + i * seconds,
    duration: 0.1,
    pitch: 36,
    velocity: 96,
    channel: 'drums',
  }));
/** Notes that begin at these beats of a song. */
const at = (bpm, beats, from = 0) =>
  beats.map((beat) => ({
    onset: from + (beat * 60) / bpm,
    duration: 0.1,
    pitch: 60,
    velocity: 96,
    channel: 'pitched',
  }));
const range = (from, to, by) => Array.from({ length: Math.round((to - from) / by) }, (_, i) => from + i * by);

describe('the tempo', () => {
  it('is the one between two that the GPU part can say', () => {
    for (const bpm of [83, 101, 113, 121, 128, 138, 163, 174]) {
      const { events, said } = clip(SONGS.house, dice(bpm), { bpm });
      assert.equal(fitGrid(events, { said }).bpm, bpm, `${said} was said`);
    }
  });

  it('has one digit behind the point when no whole number fits', () => {
    for (const bpm of [92.5, 117.5, 131.4]) {
      const { events, said } = clip(SONGS.house, dice(1), { bpm, wobble: 0.003, seconds: 10 });
      const found = fitGrid(events, { said }).bpm;
      assert.equal(found, bpm);
    }
  });

  it('stays what the visitor has typed', () => {
    const { events } = clip(SONGS.house, dice(2), { bpm: 121 });
    for (const typed of [100, 121, 125, 242]) assert.equal(fitGrid(events, { said: typed, fixed: true }).bpm, typed);
  });

  it('stays half or double when the notes fit it: that is a matter of taste', () => {
    const eighths = at(120, range(0, 16, 0.5));
    assert.equal(fitGrid(eighths, { said: 60 }).bpm, 60);
    assert.equal(fitGrid(eighths, { said: 120 }).bpm, 120);
    assert.equal(fitGrid(eighths, { said: 240 }).bpm, 240);
  });

  it('is another one when the notes do not fit the beat that was said', () => {
    const sixteenths = at(120, range(0, 16, 0.25));
    assert.equal(fitGrid(sixteenths, { said: roughly(60) }).bpm, 120, 'every second beat was counted');
    const three = at(120, [...range(0, 16, 0.5), ...range(0, 16, 4).map((beat) => beat + 0.25)]);
    assert.equal(fitGrid(three, { said: roughly(40) }).bpm, 120, 'every third one');
    const four = fitGrid(sixteenths, { said: roughly(90) });
    assert.equal(four.bpm, 120, 'three beats were heard as four');
    assert.equal(four.steps, 16);
  });

  it('is what was said when nothing contradicts it', () => {
    assert.deepEqual(fitGrid([], { said: 117.19 }), { bpm: 117, start: 0, steps: 16, clear: 0 });
    assert.deepEqual(fitGrid([], { said: 117.5, fixed: true }), { bpm: 117.5, start: 0, steps: 16, clear: 0 });
    assert.equal(fitGrid([]).bpm, 120);
    assert.equal(fitGrid(null, { said: Number.NaN }).bpm, 120);
    const [one] = kicks(1, 0.37);
    const { bpm, start } = fitGrid([one], { said: 93.75 });
    near(bpm, 93.75, 0.3);
    near(start, 0.37, 0.001, 'and the song begins with its only note');
  });
});

describe('the beginning', () => {
  it('is on the first beat, when the clip was cut too early', () => {
    const grid = fitGrid(kicks(0.5, 0.21), { said: 117.19 });
    near(grid.start, 0.21, 0.001);
    assert.equal(grid.bpm, 120);
    assert.deepEqual(
      kicks(0.5, 0.21).map(({ onset }) => stepOf(grid, onset)),
      range(0, 64, 4),
    );
  });

  it('is on the beat before the first note, when the clip begins between two beats', () => {
    // bass drums on the beat, and the first note a sixteenth before one of them
    const events = [...at(120, [0.75], -0.375 + 0.1), ...kicks(0.5, 0.225)];
    const grid = fitGrid(events, { said: 120 });
    near(grid.start, 0.225 - 0.5, 0.01);
    assert.deepEqual(
      events.slice(0, 3).map(({ onset }) => stepOf(grid, onset)),
      [3, 4, 8],
    );
  });

  it('is the beat also when chords are louder than the drums between two of them', () => {
    const { events, notes, said } = clip(
      () =>
        range(0, 64, 1).flatMap((beat) => [
          { beat, pitch: 36, channel: 'drums' },
          { beat: beat + 0.5, pitch: 42, channel: 'drums' },
          ...[60, 63, 67, 70].map((pitch) => ({ beat: beat + 0.5, pitch, channel: 'pitched' })),
        ]),
      dice(3),
      { from: 0.3 },
    );
    const grid = fitGrid(events, { said });
    events.forEach(({ onset, pitch }, i) => {
      assert.equal(stepOf(grid, onset) % 4, pitch === 36 ? 0 : 2, `the note at beat ${notes[i].beat}`);
    });
  });

  it('is found for a tempo that was typed, too', () => {
    const grid = fitGrid(kicks(0.5, 0.21), { said: 120, fixed: true });
    near(grid.start, 0.21, 0.001);
  });

  it('never puts a note before the first step', () => {
    for (let seed = 0; seed < 40; seed++) {
      const { events, said } = clip(SONGS.melody, dice(seed));
      const { start, bpm, steps } = fitGrid(events, { said });
      const first = ((events[0].onset - start) * bpm * steps) / 240;
      between(first, -0.5, steps / 4 - 0.5);
    }
    assert.equal(stepOf({ bpm: 120, start: 1, steps: 16 }, 0.5), 0, 'nor when the song is said to begin later');
  });
});

describe('the steps of a bar', () => {
  it('are twelve for a shuffle and for three notes in a beat', () => {
    const { events, said } = clip(SONGS.shuffle, dice(4), { bpm: 112 });
    const { steps, bpm } = fitGrid(events, { said });
    assert.deepEqual([steps, bpm], [12, 112]);
    assert.equal(fitGrid(at(100, range(0, 12, 1 / 3)), { said: 100 }).steps, 12);
    assert.equal(fitGrid(at(100, range(0, 12, 1 / 3)), { said: 100, fixed: true }).steps, 12);
  });

  it('are sixteen when both fit, or nearly', () => {
    assert.equal(fitGrid(kicks(0.5), { said: 120 }).steps, 16);
    // one group of three in straight music does not turn all of it around
    const straight = at(120, [...range(0, 12, 0.25), 12, 12 + 1 / 3, 12 + 2 / 3]);
    assert.equal(fitGrid(straight, { said: 120 }).steps, 16);
  });
});

describe('fine steps', () => {
  const hats = (bpm, from, to) => at(bpm, range(from, to, 0.125));

  it('are there when a drummer rolls', () => {
    const grid = fitGrid([...at(125, range(0, 16, 0.5)), ...hats(125, 3, 4), ...hats(125, 11, 12)], { said: 125 });
    assert.deepEqual([grid.bpm, grid.steps], [125, 32]);
    const thirds = at(125, [...range(0, 12, 1 / 3), ...range(4, 6, 1 / 6)]);
    assert.deepEqual([fitGrid(thirds, { said: 125 }).bpm, fitGrid(thirds, { said: 125 }).steps], [125, 24]);
  });

  it('are twice the tempo when that is not too fast', () => {
    const grid = fitGrid(hats(70, 0, 8), { said: roughly(70) });
    assert.deepEqual([grid.bpm, grid.steps], [140, 16]);
  });

  it('are fine steps when the visitor has typed the tempo', () => {
    const grid = fitGrid(hats(70, 0, 8), { said: 70, fixed: true });
    assert.deepEqual([grid.bpm, grid.steps], [70, 32]);
  });

  it('are not there for one note between two sixteenths, nor for a tremble', () => {
    const one = [...at(125, range(0, 16, 0.25)), ...at(125, [5.125])];
    assert.equal(fitGrid(one, { said: 125 }).steps, 16);
    const random = dice(4);
    for (let i = 0; i < 20; i++) {
      const { events, said } = clip(SONGS.arpeggio, random, { bpm: 100 + 4 * i, wobble: 0.02 });
      assert.equal(fitGrid(events, { said }).steps, 16, `${100 + 4 * i}`);
    }
  });
});

describe('many clips', () => {
  it('have their notes in the right place: no kind of song has become worse', () => {
    for (const [kind, song] of Object.entries(SONGS)) {
      const random = dice(9);
      const places = { before: 0, now: 0 };
      for (let i = 0; i < 30; i++) {
        const one = clip(song, random);
        const { events, said } = one;
        const right = (grid) => {
          const steps = events.map(({ onset }) => stepOf(grid, onset));
          return inPlace(steps, grid, one);
        };
        places.before += right({ bpm: Math.round(said), start: 0, steps: 16 }) / 30;
        places.now += right(fitGrid(events, { said })) / 30;
      }
      assert.ok(places.now > places.before + 0.1, `${kind}: ${places.now} after ${places.before}`);
      // From 150 on a roll is written in sixteenths, and nobody hears that.
      assert.ok(places.now > (kind === 'rolls' ? 0.9 : 0.97), `${kind}: ${places.now}`);
    }
  });

  it('that nobody plays in time are said to have no clear grid', () => {
    const random = dice(5);
    const free = Array.from({ length: 60 }, () => ({
      onset: 8 * random(),
      duration: 0.2,
      pitch: 60,
      velocity: 96,
      channel: 'pitched',
    }));
    between(fitGrid(free, { said: 117.19 }).clear, 0, 0.5);
    const { events, said } = clip(SONGS.house, random, { bpm: 120 });
    between(fitGrid(events, { said }).clear, 0.7, 1);
  });

  it('with as many notes as there can be take a moment only', () => {
    const random = dice(6);
    const wild = Array.from({ length: 2000 }, () => ({
      onset: Math.round(1000 * random()) / 100,
      duration: 0.1,
      pitch: 60,
      velocity: 96,
      channel: 'drums',
    }));
    const took = Array.from({ length: 5 }, () => {
      const start = performance.now();
      fitGrid(wild, { said: 125 });
      return performance.now() - start;
    });
    assert.ok(Math.min(...took) < 200, `${Math.min(...took)} ms`);
  });
});

describe('what is kept of it', () => {
  it('is one word for where the tempo came from', () => {
    const word = (bpm, said, fixed = false) => verdict(bpm, { said, fixed });
    assert.equal(word(120, 120.2), 'as_said');
    assert.equal(word(121, 119.7), 'corrected');
    for (const bpm of [60, 90, 160, 240]) assert.equal(word(bpm, 119.7), 'another_beat');
    assert.equal(word(90, 90, true), 'typed');
  });

  it('is the grid of a result, also of one from before', () => {
    const result = { tempoBpm: 117.5, offsetSec: -0.1, stepsPerBar: 12 };
    assert.deepEqual(gridOf(result), { bpm: 117.5, start: -0.1, steps: 12 });
    assert.deepEqual(gridOf({ tempoBpm: 121 }), { bpm: 121, start: 0, steps: 16 }, 'every code began with its clip');
  });
});
