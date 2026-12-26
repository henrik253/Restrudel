// write.test.ts — notes become code. Every text is read by the real Strudel engine and must play exactly its notes.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pitchOf } from '../src/sketch/score.ts';
import { parts } from '../src/sketch/verse.js';
import { writeCode } from '../src/sketch/write.js';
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

  it('names the black keys by the key signature, if the score has one', () => {
    const notes = [[0, 100, 66, 80, 1, 0], [100, 100, 70, 80, 1, 0], [200, 200, 73, 80, 1, 0]];
    const text = (fifths: number) => writeCode(score({ bars: 1, notes, fifths })).code;
    assert.match(text(6), /"f#4 a#4 c#5@2"/);
    assert.match(text(-6), /"gb4 bb4 db5@2"/);
  });

  it('finds one division for a beat when a score with lines has ninths', async () => {
    // five notes, each a ninth of a beat but the last one, then three sixths: rounded to hundredths, 22 looks like 7/32
    const at = [0, 11, 22, 33, 44, 50, 67, 83, 100], pitches = [81, 84, 81, 76, 72, 72, 76, 84, 81];
    const notes = at.map((x, i) => [x, (at[i + 1] ?? 400) - x, pitches[i], 80, 1, 0]);
    const s = writeCode(score({ bars: 1, notes, lines: [{ name: 'flute', sound: 'gm_flute' }], line: at.map(() => 0) }));
    assert.equal(s.code, `setcpm(96/4)
note(\`
  [a5 c6 a5 e5 c5*2 ~ e5@1.5 c6@1.5] a5@3
\`).sound("gm_flute")`);
    assert.deepEqual(await heard(s), at.map((x, i) => `${x} ${pitches[i]} gm_flute`).sort());
  });

  it('"Synth" changes the sound of every line', () => {
    const lines = [{ name: 'violin', sound: 'gm_violin' }, { name: 'cello', sound: 'gm_cello' }];
    const text = (s: object) => parts({ ...s, synth: true }).map(([x]: [string]) => x).join('');
    assert.equal(text(writeCode(score({ lines, line: LINE }))).match(/\.sound\("sawtooth"\)\.lpf\(1500\)/g)!.length, 2);
    assert.equal(text(writeCode(score())).match(/\.sound\("sawtooth"\)\.lpf\(1500\)/g)!.length, 1);
  });
});
