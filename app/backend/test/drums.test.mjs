// drums.test.mjs — is the tool's code good on its own? When the clean-up fails, it is
// the code that the visitor gets.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { BANK, drumFor, withDrums } from '../src/codegen/drums.mjs';
import { generateWithM2S } from '../src/codegen/m2s.mjs';
import { pageHas } from '../src/score/notes.mjs';
import { hear } from './helpers.mjs';
import { band, config, missing, written } from './songs.mjs';

const DRUMS = { isDrums: true };
const TONES = { isDrums: false };

/** Code as the tool writes it: one text of bars per voice. */
const tool = (...voices) =>
  ['setcpm(120/4)', ...voices.map((bars) => `$: note(\`<\n    ${bars}\n>\`)\n  .sound("piano")`)].join('\n\n');
/** The bars of every voice in a corrected code. */
const barsOf = (code) => [...code.matchAll(/`<\n([^`]+)>`/g)].map(([, body]) => body.trim().split(/\s*\n\s*/).join(' / '));

describe('the drum for a number', () => {
  it('is one that the machine has on the page, whatever was heard', () => {
    for (let number = 0; number < 128; number++) {
      assert.ok(pageHas(drumFor(number), BANK), `${number} is ${drumFor(number)}`);
    }
  });

  it('is the one that everybody expects', () => {
    const expected = {
      35: 'bd', 36: 'bd', 37: 'rim', 38: 'sd', 39: 'cp', 40: 'sd', 41: 'lt', 42: 'hh', 43: 'lt', 44: 'hh', 45: 'mt',
      46: 'oh', 47: 'mt', 48: 'ht', 49: 'cr', 50: 'ht', 51: 'rd', 54: 'hh', 56: 'rim', 57: 'cr', 59: 'rd',
    };
    for (const [number, name] of Object.entries(expected)) assert.equal(drumFor(Number(number)), name, number);
  });
});

describe('the corrected code', () => {
  it('has drums instead of notes, and every one of them once', () => {
    // b1 and c2 are two bass drums, d2 and e2 two snares.
    const { code } = withDrums(tool('[b1,c2] [c2 f#2 [d2,e2,f#2] -]'), [DRUMS]);
    assert.equal(code, 'setcpm(120/4)\n\n$: s(`<\n    bd [bd hh [sd,hh] -]\n>`)\n  .bank("RolandTR909")'.replace('\n>`', '>`'));
  });

  it('leaves the other voices as they are', () => {
    const { code } = withDrums(tool('c2 [c2 -]', '[c4,e4] [- [c#5,g5]]'), [DRUMS, TONES]);
    assert.deepEqual(barsOf(code), ['bd [bd -]', '[c4,e4] [- [c#5,g5]]']);
    assert.match(code, /\$: note\(`<[^`]+>`\)\n {2}\.sound\("piano"\)$/);
  });

  it('has as many bars in every voice', () => {
    const { code, bars } = withDrums(tool('c2 c2 c2', 'c4', '[e4 -] -'), [DRUMS, TONES, TONES]);
    assert.equal(bars, 3);
    assert.deepEqual(barsOf(code), ['bd bd bd', 'c4 - -', '[e4 -] - -']);
  });

  it('has as many bars in a row as before', () => {
    const { code } = withDrums(tool('c2 c2\n    c2 c2\n    c2', 'c4 -\n    e4'), [DRUMS, TONES]);
    assert.deepEqual(barsOf(code), ['bd bd / bd bd / bd', 'c4 - / e4 - / -']);
  });

  it('is not there when the tool writes in another way than we know', () => {
    const good = tool('c2 c2', 'c4');
    assert.ok(withDrums(good, [DRUMS, TONES]));
    for (const [what, code, voices] of [
      ['a voice too few', good, [DRUMS]],
      ['another beginning', good.replace('setcpm(120/4)', 'setcps(0.5)')],
      ['no beginning', good.replace('setcpm(120/4)\n\n', '')],
      ['another function', good.replace('note(', 'n(')],
      ['a volume', good.replace('.sound("piano")', '.sound("piano").gain(.5)')],
      ['a name that is no note', good.replace('c4', 'x4')],
      ['a repeated note', good.replace('c4', 'c4*2')],
      ['a flat', good.replace('c4', 'eb4')],
      ['nothing', ''],
    ]) {
      assert.equal(withDrums(code, voices ?? [DRUMS, TONES]), null, what);
    }
  });
});

describe('what comes out of the tool', { skip: missing }, () => {
  it('plays what was heard: every drum at its place, every note at its pitch', async () => {
    const { code, bars } = await written(band);
    assert.equal(bars, 5);
    const { cps, notes } = await hear(code, bars + 1);
    assert.equal(cps, 0.5);
    const step = 60 / band.bpm / 4;
    const place = (n) => Math.round(16 * n.begin.split('/').reduce((above, below) => above / below));
    const plays = notes.filter((n) => place(n) < 16 * bars).map((n) => `${place(n)} ${n.pitch ?? n.sound}`);
    const heard = band.events.map((e) => `${Math.round(e.onset / step)} ${e.channel === 'drums' ? drumFor(e.pitch) : e.pitch}`);
    assert.deepEqual(plays.sort(), [...new Set(heard)].sort());
    assert.deepEqual(
      notes.filter((n) => place(n) >= 16 * bars).map((n) => `${place(n) - 16 * bars} ${n.pitch ?? n.sound}`).sort(),
      plays.filter((n) => Number.parseInt(n, 10) < 16).sort(),
      'and after the last bar it begins again, all voices at once',
    );
  });

  it('is there on the page: every instrument that it knows', async () => {
    const events = Array.from({ length: 128 }, (_, program) => ({
      onset: 0, duration: 0.5, pitch: 60, velocity: 90, channel: 'pitched', program,
    }));
    const { playable, meta } = await generateWithM2S({ events, tempoBpm: 120, config });
    assert.equal(meta.corrected, true);
    const sounds = [...playable.matchAll(/\.sound\("(\w+)"\)/g)].map(([, sound]) => sound);
    assert.equal(sounds.length, 128);
    assert.deepEqual(sounds.filter((sound) => !pageHas(sound)), []);
    assert.ok(new Set(sounds).size > 90, `${new Set(sounds).size} different ones`);
  });

  it('is left alone when it looks different, and that is said', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'another-tool-'));
    try {
      const other = 'setcpm(30)\\n\\n$: n("0 2 4").scale("C:minor").s("piano")';
      await writeFile(join(dir, 'Midi-to-Strudel.py'), `open('result.txt', 'w').write('${other}')\n`);
      const { code, playable, bars, meta, validation } = await generateWithM2S({
        events: band.events, tempoBpm: band.bpm, config: { ...config, m2s: { ...config.m2s, dir } },
      });
      assert.equal(playable, code);
      assert.deepEqual([meta.corrected, meta.drumBank, bars], [false, undefined, 5]);
      assert.equal(validation.notes.filter((n) => n.voice === 1).length, 30, 'two rounds of five bars');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
