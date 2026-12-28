// A song has to be the same here as on strudel.cc: each of these goes to our evaluator
// and to Strudel's own REPL.
//   npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repl } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { evalStrudel } from '../strudel_eval.mjs';

const played = (pattern, cps) =>
  pattern
    .queryArc(0, 4, { _cps: cps })
    .filter((hap) => hap.hasOnset())
    .map((hap) => [hap.whole.begin.valueOf(), hap.duration.valueOf(), hap.value]);

async function here(code, options) {
  const { pattern, cps } = await evalStrudel(code, options);
  return { cps, notes: played(pattern, cps) };
}

async function inTheRepl(code) {
  const { evaluate, scheduler } = repl({ defaultOutput() {}, getTime: () => 0, transpiler, setInterval() {}, clearInterval() {} });
  const pattern = await evaluate(code, false);
  return { cps: scheduler.cps, notes: played(pattern, scheduler.cps) };
}

const SONGS = {
  'a tempo in cycles per minute': 'setcpm(30); note("c3 e3")',
  'the same names with a large letter': 'setCps(0.7); setCpm(100); s("bd sd")',
  '.cpm() without a tempo': 's("bd sd").cpm(90)',
  '.cpm() is reckoned from the tempo': 'setcps(1); s("bd sd").cpm(90)',
  'voices, two of them muted': '$: s("bd")\n_$: s("sd*4")\n$: s("hh*2")\nx_: s("cp")',
  'two voices with the same name': 'a: s("bd*8")\nb: s("hh")\na: s("sd*2")',
  'a voice that plays alone': 'S$: s("bd")\n$: s("sd*4")',
  'a change of the whole song': '$: s("bd")\n$: s("hh*2")\nall(x => x.fast(2))\nall(x => x.rev().room(.2))',
  'a change of every voice': '$: s("bd")\n$: s("hh*2")\neach(x => x.fast(2))',
  'a change without any voice': 'each(x => x.fast(2))\nall(x => x.gain(.5))\ns("bd sd")',
  'the voices before hush() are gone': '$: s("bd*4")\nall(x => x.fast(2))\neach(x => x.gain(.5))\nhush()\n$: s("cp")',
  'loops that fill the bar': 'setcps(0.6)\n$: s("breaks").loopAt(2)\n$: s("breaks").fit()\n$: s("breaks").splice(4, "0 2")',
  'all of the mini-notation, and the same text twice':
    '$: note(`<[c3 e3@3 ~ g3!2] [c3,e3,g3](3,8,<0 2>) {c4 d4 e4}%4 c3 .. e3>`).s("saw")\n$: s("bd? [hh|cp]*4 _ sd:2/2").every("<2 3>", x => x.fast("2"))\n$: s("bd? [hh|cp]*4 _ sd:2/2")',
};
for (const [name, code] of Object.entries(SONGS))
  test(name, async () => {
    const ours = await here(code);
    assert.ok(ours.notes.length > 0);
    assert.deepEqual(ours, await inTheRepl(code));
    assert.deepEqual(await here(code, { places: false }), ours, 'without the places in the code');
  });

test('without the places in the code, a mistake is still found, in the same line', async () => {
  const wrong = [
    'setcpm(30)\n$: s("bd")\n$: note(`<c3\n  [e3 g3>`)',
    '$: s("bd [sd")\n$: s("hh]")',
    'setcpm(30)\nconst unused = () => note("c3 [")\ns("bd")', // the page would stumble over it, too
    '$: s("bd").nothing()\n$: s("bd [sd")',
    's("bd"',
  ];
  const mistake = (code, options) => here(code, options).then(() => 'none', (e) => e.message);
  for (const code of wrong) {
    const message = await mistake(code);
    assert.notEqual(message, 'none');
    assert.equal(await mistake(code, { places: false }), message);
  }
  assert.match(await mistake(wrong[0], { places: false }), /parse error at line 4/);
  assert.match(await mistake(wrong[2], { places: false }), /parse error at line 2/);
});

test('an event knows its voice, and its place in the code unless nobody wants it', async () => {
  const code = '$: s("bd*2").gain("1 .5")\n_$: s("cp")\nx: note("c3 e3").s("saw").lpf(300)\nall(x => x.room(.2))';
  for (const places of [true, false]) {
    const { pattern, voices } = await evalStrudel(code, { places });
    const events = pattern.queryArc(0, 1).filter((hap) => hap.hasOnset());
    assert.equal(voices, 2);
    assert.deepEqual(events.map((hap) => [hap.context.voice, hap.value.s]), [[1, 'bd'], [1, 'bd'], [2, 'saw'], [2, 'saw']]);
    assert.equal(events.every((hap) => hap.context.locations?.length > 0), places);
  }
});

test('generated code gets nothing that only strudel.cc has', async () => {
  await assert.rejects(here("samples('github:a/b'); s('bd')"), /samples is not defined/);
  await assert.rejects(here('note("c3").piano()'), /piano is not a function/);
  await assert.rejects(here('note("c3")._pianoroll()'), /_pianoroll is not a function/);
});

test('a song from strudel.cc may bring its own sounds, draw, and use the piano of the site', async () => {
  const asked = [];
  const code = `await samples('github:a/b')
    $: note("c3 e6").piano()._pianoroll()
    $: s("x").gain(slider(0.3, 0, 1)).scope()
    $: note("c2").midi()`;
  const { pattern, cps } = await evalStrudel(code, { samples: (...what) => asked.push(what) });
  assert.deepEqual(asked, [['github:a/b']]);
  const values = played(pattern, cps).map(([, , value]) => value);
  const [low, high] = ['c3', 'e6'].map((name) => values.find(({ note }) => note === name));
  assert.deepEqual([low.s, low.clip, low.release], ['piano', 1, 0.1]);
  assert.ok(low.pan < 0.5 && high.pan > 0.6, `${low.pan} ${high.pan}`);
  assert.equal(values.find(({ s }) => s === 'x').gain, 0.3);
  assert.equal(values.length, 4 * 3); // two piano notes and one x in each of four cycles, nothing of the MIDI voice
});
