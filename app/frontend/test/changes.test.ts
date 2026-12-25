// changes.test.ts — what the highlighter marks after a change (src/sketch/changes.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { changesIn, inWords } from '../src/sketch/changes.ts';

const CODE = [
  'setcpm(120/4)',
  '',
  '$: note("<c2 c2 g1 c2>*2")',
  '  .s("sawtooth").lpf(800)',
  '  .gain(.7)',
  '',
  '$: s("bd ~ sd ~, hh*8")',
  '  .gain(.9)',
].join('\n');
/** The marked words, and the sentence. */
const seen = (before: string, after: string) => {
  const changes = changesIn(before, after);
  return [changes.marks.map(([from, to]) => after.slice(from, to)), inWords(changes)];
};

test('one number: one stroke, exactly there', () => {
  assert.deepEqual(seen(CODE, CODE.replace('800', '320')), [['320'], '1 line is different.']);
});

test('several changes in several lines', () => {
  const after = CODE.replace('lpf(800)', 'lpf(320).room(.4)').replace('.gain(.9)', '.gain(.5)');
  assert.deepEqual(seen(CODE, after), [['320).room(.4', '.5'], '2 lines are different.']);
});

test('a new line is marked as a whole, without its blanks', () => {
  const after = CODE.replace('  .gain(.7)', '  .gain(.7)\n  .room(.4)');
  assert.deepEqual(seen(CODE, after), [['.room(.4)'], '1 line is different.']);
});

test('something is gone from a line: there is nothing new in it, so the whole line is marked', () => {
  assert.deepEqual(seen(CODE, CODE.replace('.lpf(800)', '')), [['.s("sawtooth")'], '1 line is different.']);
});

test('whole lines are gone: nothing to mark, but it is said', () => {
  assert.deepEqual(seen(CODE, CODE.replace('\n  .gain(.7)', '')), [[], '1 line is gone.']);
  assert.deepEqual(seen(CODE, CODE.split('\n').slice(0, 5).join('\n').replace('.7', '.2')), [['.2'], '1 line is different, 3 lines are gone.']);
});

test('an instrument is replaced: one stroke, not a row of small ones', () => {
  const [marks] = seen(CODE, CODE.replace('.s("sawtooth").lpf(800)', '.s("gm_pad_warm").attack(.2)'));
  assert.deepEqual(marks, ['.s("gm_pad_warm").attack(.2)']);
});

test('no stroke runs over the end of a line', () => {
  const after = CODE.replace('$: note("<c2 c2 g1 c2>*2")\n  .s("sawtooth")', '$: note("<c2 c2 g1 e2>*4")\n  .s("square")');
  const { marks } = changesIn(CODE, after);
  assert.ok(marks.length >= 2);
  for (const [from, to] of marks) assert.doesNotMatch(after.slice(from, to), /\n/);
});

test('the same code: nothing', () => {
  assert.deepEqual(seen(CODE, CODE), [[], 'Nothing is different.']);
  assert.deepEqual(changesIn('', '').marks, []);
});

test('written anew: nothing stands out, so it is only said', () => {
  const { most } = changesIn(CODE, 'setcpm(90/4)\n\nstack(\n  s("rim*4"),\n  note("e4 f4 g4").s("piano").room(1)\n)');
  assert.equal(most, true);
  assert.equal(inWords(changesIn(CODE, 'stack(\n  s("rim*4"),\n  note("e4 f4")\n)')), 'Nearly all of it is new.');
});

test('two very long codes are compared in a moment', () => {
  const long = Array.from({ length: 700 }, (_, i) => `$: note("c${i % 7} e${i % 5} g${i % 3}").gain(.${i % 10})`);
  const other = long.map((line, i) => (i % 2 ? line : line.replace('gain', 'room')));
  const t0 = performance.now();
  const { marks } = changesIn(long.join('\n'), other.join('\n'));
  assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
  assert.ok(marks.length >= 300);
  assert.equal(changesIn(long.join('\n'), long.map((l) => `${l}!`).concat(long).join('\n')).lines > 0, true);
});
