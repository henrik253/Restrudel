// tempo.test.ts — faster and slower without a server (src/sketch/tempo.ts), in
// every form in which the converter, the AI and people write the tempo.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { atTempo, cyclesOf, FASTEST, retimed, SLOWEST, stepFrom, tempoOf } from '../src/sketch/tempo.ts';

test('every code the converter has written: one line changes, and nothing else', () => {
  const results = JSON.parse(readFileSync(new URL('./fixtures/results.json', import.meta.url), 'utf8')) as
    Record<string, { code: string; tempoBpm: number }>;
  assert.ok(Object.keys(results).length >= 3);
  for (const { code, tempoBpm } of Object.values(results)) {
    const tempo = tempoOf(code)!;
    assert.equal(code.split('\n')[0], `setcpm(${tempo}/4)`);
    assert.ok(Math.abs(tempo - tempoBpm) <= 1, 'the tool cuts 75.99 down to 75, and 75 is what one hears');
    const faster = atTempo(code, 133);
    assert.equal(tempoOf(faster), 133);
    assert.deepEqual(faster.split('\n').slice(1), code.split('\n').slice(1));
    assert.equal(faster.split('\n')[0], 'setcpm(133/4)');
    assert.equal(atTempo(faster, tempo), code, 'and back again');
  }
});

test('the forms people write, each kept as it is where that is possible', () => {
  for (const [line, bpm, at97] of [
    ['setcpm(96/4)', 96, 'setcpm(97/4)'],
    ['setCpm( 96 / 3 )', 96, 'setCpm(97/3)'],
    ['setcpm(92.5/4)', 92.5, 'setcpm(97/4)'],
    ['setcpm(24)', 96, 'setcpm(97/4)'],
    ['setcps(96/60/4)', 96, 'setcps(97/60/4)'],
    ['setCps(.4)', 96, 'setcpm(97/4)'],
    ['setcps(0.5)', 120, 'setcpm(97/4)'],
  ] as const) {
    assert.equal(tempoOf(`${line}\ns("bd")`), bpm, line);
    assert.equal(atTempo(`${line}\ns("bd")`, 97), `${at97}\ns("bd")`, line);
  }
});

test('the same for the clock of Strudel, in cycles a second', () => {
  for (const [line, cycles] of [
    ['setcpm(96/4)', 0.4],
    ['setcpm(90/3)', 0.5],
    ['setcpm(30)', 0.5],
    ['setcps(.4)', 0.4],
    ['setcps(96/60/4)', 0.4],
    ['setcpm(0)', null],
    ['setcpm(96/0)', null],
    ['setcpm(tempo)', null],
    ['', null],
  ] as const) {
    const got = cyclesOf(`${line}\ns("bd")`);
    assert.ok(cycles === null ? got === null : Math.abs(got! - cycles) < 1e-9, `${line}: ${got}`);
  }
});

test('a tempo one has to calculate is not read, but it can be replaced', () => {
  for (const line of ['setcpm(slider(30, 10, 60))', 'setcpm(120/4 + 1)', 'setcpm(tempo)', 'setcpm()']) {
    assert.equal(tempoOf(`${line}; s("bd")`), null, line);
    assert.equal(atTempo(`${line}; s("bd")`, 97), 'setcpm(97/4); s("bd")', line);
  }
});

test('no such line: it gets one in front', () => {
  assert.equal(tempoOf('s("bd")'), null);
  assert.equal(atTempo('s("bd")', 97), 'setcpm(97/4)\ns("bd")');
});

test('a tempo in a remark or in quotes is none, and the last one counts', () => {
  const code = '// setcpm(60/4)\n/* setcpm(61/4) */\nsetcpm(62/4)\ns("bd").label("setcpm(63/4)")\nsetcpm(64/4) // not setcpm(65/4)';
  assert.equal(tempoOf(code), 64);
  assert.equal(atTempo(code, 97), code.replace('setcpm(64/4)', 'setcpm(97/4)'));
  assert.equal(tempoOf('// setcpm(60/4)'), null);
  assert.equal(tempoOf('resetcpm(60/4)'), null);
});

test('somebody is typing the line just now', () => {
  assert.equal(tempoOf('setcpm(12'), null);
  assert.equal(tempoOf('setcpm(96/4)\nsetcpm(12'), 96);
  assert.equal(tempoOf('setcpm(1.2.3/4)'), null);
});

test('one step lands on whole numbers and stays within reach', () => {
  assert.deepEqual([stepFrom(96, 1), stepFrom(96, -1)], [97, 95]);
  assert.deepEqual([stepFrom(92.5, 1), stepFrom(92.5, -1)], [93, 92]);
  assert.deepEqual([stepFrom(FASTEST, 1), stepFrom(SLOWEST, -1)], [FASTEST, SLOWEST]);
});

test('a song whose code has got another tempo: every place behind that line moves along', () => {
  const code = 'setcpm(96/4)\nnote("c4 e4")';
  const from = code.indexOf('c4');
  const score = { bars: 1, beat: 4, bpm: 96, notes: [[0, 100, 60, 80, 1, 0, 0], [100, 100, 64, 80, 1, 0, 1]], code, spots: [from, from + 2, from + 3, from + 5] };
  const faster = retimed(score, atTempo(code, 104));
  assert.equal(faster.bpm, 104);
  const named = (s: typeof faster) => [0, 1].map((i) => s.code.slice(s.spots[2 * i], s.spots[2 * i + 1]));
  assert.deepEqual(named(faster), ['c4', 'e4']);
  const bare = retimed({ ...score, code: 'note("c4 e4")', spots: [6, 8, 9, 11] }, atTempo('note("c4 e4")', 104));
  assert.deepEqual(named(bare), ['c4', 'e4'], 'also behind a line that was not there before');
});
