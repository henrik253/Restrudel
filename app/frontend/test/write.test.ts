// write.test.ts — notes become code. Every text is read by the real Strudel engine and must play exactly its notes.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pitchOf } from '../src/sketch/score.ts';
import { parts, writeCode } from '../src/sketch/write.js';
import { strudel } from './strudel.ts';

interface Written { code: string; bars: number; beat: number; notes: number[][]; lines?: { name: string; sound: string }[] }

/** [start, pitch, sound] of everything that Strudel plays in one round, sorted. */
async function heard(s: Written): Promise<string[]> {
  const { pattern } = await strudel(s.code);
  return pattern.queryArc(0, s.bars).filter((h: { hasOnset(): boolean }) => h.hasOnset())
    .map((h: { whole: { begin: unknown }; value: { note?: string; s: string } }) =>
      `${Math.round(Number(h.whole.begin) * s.beat * 100)} ${pitchOf(h.value.note) ?? ''} ${h.value.s}`).sort();
}

// two bars for two hands: the right one sings, the left one holds a chord under it
const RIGHT = [[0, 100, 76], [100, 100, 74], [200, 200, 72], [400, 400, 74]];
const LEFT = [[0, 400, 48], [0, 400, 55], [400, 200, 47], [600, 200, 43]];
const score = (more = {}) => ({
  title: 'Two hands', bars: 2, beat: 4, bpm: 96, rounds: 1,
  notes: [...RIGHT.map((n) => [...n, 80, 1, 0]), ...LEFT.map((n) => [...n, 80, 0, 2])],
  ...more,
});
const LINE = [0, 0, 0, 0, 1, 1, 1, 1];

describe('writeCode', () => {
  it('writes melody, chords and bass as it always has', () => {
    assert.equal(writeCode(score()).code, `setcpm(96/4)
stack(
  // melody
  note("<[e5 d5 c5@2] d5>"),
  // bass
  note("<[c3,g3] [b2 g2]>")
).sound("piano")`);
  });

  it('writes the lines a score brings along, each with its name', async () => {
    const lines = [{ name: 'right hand', sound: 'piano' }, { name: 'left hand', sound: 'piano' }];
    const s = writeCode(score({ lines, line: LINE }));
    assert.equal(s.code, `setcpm(96/4)
stack(
  // right hand
  note("<[e5 d5 c5@2] d5>"),
  // left hand
  note("<[c3,g3] [b2 g2]>")
).sound("piano")`);
    assert.deepEqual(await heard(s), [...RIGHT, ...LEFT].map(([at, , p]) => `${at} ${p} piano`).sort());
    // what a note is for the drawing has not changed
    assert.deepEqual(s.notes.map((n: number[]) => n[5]), score().notes.map((n) => n[5]));
  });

  it('gives every instrument its own sound', async () => {
    const lines = [{ name: 'violin', sound: 'gm_violin' }, { name: 'cello', sound: 'gm_cello' }];
    const s = writeCode(score({ lines, line: LINE }));
    assert.equal(s.code, `setcpm(96/4)
stack(
  // violin
  note(\`<
    [e5 d5 c5@2]
    d5
  >\`).sound("gm_violin"),
  // cello
  note(\`<
    [c3,g3]
    [b2 g2]
  >\`).sound("gm_cello")
)`);
    assert.deepEqual(await heard(s), [
      ...RIGHT.map(([at, , p]) => `${at} ${p} gm_violin`), ...LEFT.map(([at, , p]) => `${at} ${p} gm_cello`)].sort());
  });

  it('writes one line alone without a name, and drums beside lines', async () => {
    const violin = [{ name: 'violin', sound: 'gm_violin' }];
    const alone = writeCode({ ...score({ lines: violin, line: [0, 0, 0, 0] }), notes: score().notes.slice(0, 4) });
    assert.equal(alone.code, 'setcpm(96/4)\nnote("<[e5 d5 c5@2] d5>")\n  .sound("gm_violin")');
    const drums = [[0, 100, -1, 80, 0, 3], [200, 100, -1, 80, 0, 3], [400, 100, -1, 80, 0, 3], [600, 100, -1, 80, 0, 3]];
    const s = writeCode({ ...score({ lines: violin }), line: [0, 0, 0, 0, 0, 0, 0, 0], notes: [...score().notes.slice(0, 4), ...drums] });
    assert.match(s.code, /\/\/ violin\n[^]*\/\/ drums\n {2}s\("bd bd"\)/);
    assert.equal((await heard(s)).filter((x) => x.endsWith('bd')).length, 4);
  });

  it('"Synth" changes the sound of every line', () => {
    const lines = [{ name: 'violin', sound: 'gm_violin' }, { name: 'cello', sound: 'gm_cello' }];
    const text = (s: object) => parts({ ...s, synth: true }).map(([x]: [string]) => x).join('');
    assert.equal(text(writeCode(score({ lines, line: LINE }))).match(/\.sound\("sawtooth"\)\.lpf\(1500\)/g)!.length, 2);
    assert.equal(text(writeCode(score())).match(/\.sound\("sawtooth"\)\.lpf\(1500\)/g)!.length, 1);
  });
});
