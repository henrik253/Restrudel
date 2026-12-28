import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drumFor } from '../src/codegen/sounds.mjs';
import { describeGrids, midiNoteName, toStepGrid } from '../src/llm/describe.mjs';

const SIXTEENTHS = { bpm: 120, start: 0, steps: 16 }; // a beat is 0.5 s, a step 0.125 s

const drum = (onset, pitch) => ({ onset, duration: 0.1, pitch, velocity: 100, channel: 'drums' });
const note = (onset, pitch) => ({ onset, duration: 0.4, pitch, velocity: 96, channel: 'pitched' });

test('midiNoteName maps MIDI numbers like the python port', () => {
  assert.equal(midiNoteName(36), 'c2');
  assert.equal(midiNoteName(33), 'a1');
  assert.equal(midiNoteName(61), 'cs4');
  assert.equal(midiNoteName(63), 'eb4');
});

test('quantizes onsets to the 16th grid at 120 bpm', () => {
  const { grids, nBars } = toStepGrid([drum(0, 36), drum(0.5, 36), drum(1.0, 36), drum(1.5, 36)], SIXTEENTHS);
  assert.equal(nBars, 1);
  const row = grids.get('drums').get(0);
  assert.equal(row.join(' '), 'bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~');
});

test('off-grid onsets round to the nearest step', () => {
  const { grids } = toStepGrid([drum(0.13, 38)], SIXTEENTHS); // 0.13 s = step 1.04 -> step 1
  assert.equal(grids.get('drums').get(0)[1], 'sd');
});

test('simultaneous events stack with a comma', () => {
  const { grids } = toStepGrid([drum(0, 36), drum(0, 38)], SIXTEENTHS);
  assert.equal(grids.get('drums').get(0)[0], 'bd,sd');
});

test('drums have the names that they have in the code, pitched voices use note names', () => {
  const kit = [36, 38, 42, 46, 49, 51, 56, 81];
  const { grids } = toStepGrid([...kit.map((pitch, i) => drum(i * 0.125, pitch)), note(0, 33)], SIXTEENTHS);
  assert.deepEqual(grids.get('drums').get(0).slice(0, kit.length), kit.map(drumFor));
  assert.equal(grids.get('pitched').get(0)[0], 'a1');
});

test('counts from where the song begins, and never before it', () => {
  const { grids, nBars } = toStepGrid([drum(0, 42), drum(0.04, 36), drum(0.54, 38), drum(2.04, 36)], { ...SIXTEENTHS, start: 0.04 });
  assert.equal(nBars, 2);
  assert.equal(grids.get('drums').get(0).join(' '), 'hh,bd ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~');
  assert.equal(grids.get('drums').get(1)[0], 'bd');
});

test('a bar can have other steps, and the model is told which', () => {
  const thirds = Array.from({ length: 12 }, (_, i) => drum(i / 6, 42));
  const grid = { bpm: 120, start: 0, steps: 12 };
  const { grids, nBars } = toStepGrid(thirds, grid);
  assert.equal(nBars, 1);
  const text = describeGrids(grids, nBars, grid);
  assert.match(text, /^Tempo: 120 bpm; 1 bar\(s\) of 4\/4, 12 steps per bar\.\n/);
  assert.match(text, /\(steps are thirds of a beat, '~' = rest\):\n {2}bar 1: (hh ){11}hh$/);
  for (const [steps, name] of [[16, '16th notes'], [24, 'sixths of a beat'], [32, '32nd notes']]) {
    assert.match(describeGrids(grids, nBars, { ...grid, steps }), new RegExp(`${steps} steps per bar[^]*steps are ${name},`));
  }
});

test('describeGrids folds repeated bars', () => {
  const events = [];
  for (const bar of [0, 1]) for (let beat = 0; beat < 4; beat++) events.push(drum(bar * 2 + beat * 0.5, 36));
  const { grids, nBars } = toStepGrid(events, SIXTEENTHS);
  const text = describeGrids(grids, nBars, SIXTEENTHS);
  assert.match(text, /Tempo: 120 bpm; 2 bar\(s\)/);
  assert.match(text, /bar 1: bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~ bd ~ ~ ~/);
  assert.match(text, /bar 2: \(same as bar 1\)/);
});

test('a second bar with different content is written out', () => {
  const events = [drum(0, 36), drum(2.0, 38)]; // bar 1: bd, bar 2: sd
  const { grids, nBars } = toStepGrid(events, SIXTEENTHS);
  const text = describeGrids(grids, nBars, SIXTEENTHS);
  assert.equal(nBars, 2);
  assert.match(text, /bar 2: sd/);
});
