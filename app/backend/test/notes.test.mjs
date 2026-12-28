// notes.test.mjs — does the comparison find every note that has changed, and nothing else?
//
// The songs go through the real tool, and the real engine reads every code.
import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';

import { bar as barOf, steps, words } from '../src/codegen/drums.mjs';
import { compareNotes, listed, pageHas } from '../src/score/notes.mjs';
import { findDataGenDir, hear } from './helpers.mjs';
import { band, longest, missing, piano, written } from './songs.mjs';

const at = ({ begin }) => begin.split('/').reduce((above, below) => above / below);

/** Compares two codes over `bars` bars, and the beginning of the next round. */
const compare = async (one, other, bars = 4) => compareNotes(await hear(one, bars + 1), await hear(other, bars + 1), { bars });

/** One voice of a code (from 1 on), taken apart for a change and put together again. */
function change(code, voice, how) {
  const parts = code.split('\n\n');
  const [, name, body, end] = /^\$: (\w+)\(`<\n([^`]+)>`\)([^]*)$/.exec(parts[voice]);
  const song = { name, bars: words(body).map(steps), end };
  how(song);
  parts[voice] = `$: ${song.name}(\`<\n${song.bars.map(barOf).join(' ')}>\`)${song.end}`;
  return parts.join('\n\n');
}

const NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
/** "b4" and 1 -> "c5" */
function higher(name, by) {
  const [, tone, octave] = /^(\D+)(\d)$/.exec(name);
  const pitch = NAMES.indexOf(tone) + 12 * octave + by;
  return `${NAMES[pitch % 12]}${Math.floor(pitch / 12)}`;
}

/** Changes the first note of a bar: `how` gets its name and gives back what stands there instead. */
const firstNote = (how) => (song, bar) => {
  const step = song.bars[bar - 1].find((names) => names.length);
  step[0] = how(step[0], 16 / song.bars[bar - 1].length);
};
/** "1 1 0 1": something for one bar only. */
const only = (song, bar, there, otherwise) => `<${song.bars.map((_, i) => (i === bar - 1 ? there : otherwise)).join(' ')}>`;

// What an AI could do to a voice in one bar, and what the comparison has to call it.
const DAMAGE = {
  'a note is gone': [(song, bar) => { song.bars[bar - 1].find((names) => names.length).shift(); }, { missing: 1 }],
  'a note too much': [(song, bar) => { song.bars[bar - 1].at(-1).push(song.name === 's' ? 'cp' : 'c8'); }, { extra: 1 }],
  'a semitone too high': [firstNote((name) => higher(name, 1)), { changed: 1 }, 'note'],
  'an octave too high': [firstNote((name) => higher(name, 12)), { changed: 1 }, 'note'],
  'a sixteenth too late': [firstNote((name, long) => (long > 1 ? `[- ${name}@${long - 1}]` : `[- ${name}]`)), { moved: 1 }],
  'half as long': [firstNote((name) => `[${name} -]`), { length: 1 }, 'note'],
  'another drum': [firstNote(() => 'cp'), { changed: 1 }, 's'],
  'no volume': [(song, bar) => { song.end += `.gain("${only(song, bar, 0, 1)}")`; }, { silent: 'all' }],
  'hardly any volume': [(song, bar) => { song.end += `.velocity("${only(song, bar, 0.005, 1)}")`; }, { silent: 'all' }],
  'a sound that the page does not have': [(song, bar) => { song.end += `.s("${only(song, bar, 'gm_electric_bass', 'piano')}")`; }, { silent: 'all' }, 'note'],
  'a drum that the machine does not have': [(song, bar) => { song.end = `.bank("${only(song, bar, 'LinnLM2000', 'RolandTR909')}")`; }, { silent: 'all' }, 's'],
  'the bar is empty': [(song, bar) => { song.bars[bar - 1] = [[]]; }, { missing: 'all' }],
  'the bar is another one': [(song, bar) => { song.bars[bar - 1] = [[song.name === 's' ? 'cb' : 'c8']]; }, null],
};

describe('a changed note', { skip: missing }, () => {
  const songs = { 'drums, bass and chords': band, 'a piano alone': piano, 'the longest clip': longest };
  /** What the song plays when only this voice of it has changed: the others are not read again. */
  const withVoice = async ({ code, bars, plays }, voice, damaged) => {
    const parts = damaged.split('\n\n');
    const { cps, notes } = await hear(`${parts[0]}\n\n${parts[voice]}`, bars + 1);
    return { cps, notes: [...plays.notes.filter((n) => n.voice !== voice), ...notes.map((n) => ({ ...n, voice }))] };
  };
  const codes = new Map();
  before(async () => {
    for (const [name, song] of Object.entries(songs)) {
      const { code, bars } = await written(song);
      codes.set(name, { code, bars, plays: await hear(code, bars + 1) });
    }
  });

  for (const name of Object.keys(songs)) {
    it(`is found in every voice, in the first bar and in the last: ${name}`, async () => {
      const { code, bars, plays } = codes.get(name);
      const kinds = code.split('\n\n').map((voice) => /note|s/.exec(voice.slice(3))?.[0]);
      let checked = 0;
      for (let voice = 1; voice < kinds.length; voice++) {
        const kind = kinds[voice];
        // The longest one takes its time: one voice with drums and one with notes are enough of it.
        if (songs[name] === longest && kinds.indexOf(kind, 1) !== voice) continue;
        const inBar = (bar) => plays.notes.filter((n) => n.voice === voice && Math.floor(at(n)) === bar - 1).length;
        const full = Array.from({ length: bars }, (_, i) => i + 1).filter(inBar);
        for (const [what, [how, expected, where]] of Object.entries(DAMAGE)) {
          if (where && where !== kind) continue;
          for (const bar of new Set([full[0], full.at(-1)])) {
            const damaged = change(code, voice, (song) => how(song, bar));
            const found = compareNotes(plays, await withVoice(codes.get(name), voice, damaged), { bars });
            const here = `${what}, voice ${voice}, bar ${bar}: ${JSON.stringify(found)}`;
            assert.equal(found.same, false, here);
            assert.ok(found.what, here);
            assert.match(found.lines.join(), new RegExp(`voice ${voice}`), here);
            if (found.count < 4) assert.match(found.lines[0], new RegExp(`bar ${bar}, step`), here);
            for (const [count, n] of Object.entries(expected ?? {})) {
              assert.equal(found[count], n === 'all' ? inBar(bar) : n, here);
              assert.equal(found.count, found[count], here);
            }
            checked++;
          }
        }
      }
      assert.ok(checked >= 20, `${checked}`);
    });

    it(`and so is a whole voice, and the tempo: ${name}`, async () => {
      const { code, bars, plays } = codes.get(name);
      const parts = code.split('\n\n');
      const against = async (other) => compareNotes(plays, await hear(other, bars + 1), { bars });
      const size = plays.notes.filter((n) => n.voice === 1 && at(n) < bars).length;

      const twice = await against([...parts, parts[1]].join('\n\n'));
      assert.deepEqual([twice.count, twice.extra, twice.tempo], [size, size, false]);
      assert.match(twice.lines.at(0), new RegExp(`voice ${parts.length}: all \\d+ notes are too much`));

      const gone = await against([parts[0], ...parts.slice(2), '$: silence'].join('\n\n'));
      assert.deepEqual([gone.count, gone.missing], [size, size]);
      const quiet = await against([parts[0], `${parts[1]}.gain(0)`, ...parts.slice(2)].join('\n\n'));
      assert.deepEqual([quiet.count, quiet.silent], [size, size]);
      assert.match(quiet.lines[0], /^voice 1: all \d+ notes are not heard: they have no volume$/);

      const faster = await against(code.replace(/setcpm\((\d+)/, (_, bpm) => `setcpm(${Number(bpm) + 1}`));
      assert.deepEqual([faster.same, faster.count, faster.tempo, faster.what], [false, 0, true, 'the tempo']);
      const none = await against(code.replace(/setcpm.*/, ''));
      assert.match(none.lines[0], /^the tempo is not said instead of \d+$/);
      assert.equal((await against(code)).same, true);
    });
  }

  it('is not lost in a loop: the next round is compared, too', async () => {
    const { code, bars } = codes.get('drums, bass and chords');
    const longer = change(code, 1, (song) => song.bars.push([[]]));
    const found = await compare(code, longer, bars);
    assert.deepEqual([found.same, found.count, found.loop, found.what], [false, 0, true, 'the loop']);
    assert.match(found.lines[0], /every voice needs exactly 5 bars/);
    const shorter = await compare(code, change(code, 1, (song) => song.bars.pop()), bars);
    assert.ok(shorter.extra > 0, 'in its last bar it is at its beginning again');
  });
});

describe('a change that nobody hears', { skip: findDataGenDir() ? false : 'data_gen node_modules not installed' }, () => {
  const tune = '$: note("<[c#4 - e4 -] [a3 c#4] [c2 c2]>").s("sawtooth")';
  const beat = '$: s("<[bd - sd -] [[bd,hh] hh]>").bank("RolandTR909")';
  const SAME = {
    'other names for the same pitch': ['note("c#4 c#4 c#4 c#4 c#4 c#4").s("saw")', 'note("C#4 db4 cs4 Df4 61 bx4").s("saw")'.replace('bx4', 'b##3')],
    '~ for -': [tune, tune.replaceAll('-', '~')],
    'stack() for $:': [`${tune}\n${beat}`, `stack(${tune.slice(3)}, ${beat.slice(3)})`],
    '.sound for .s': [tune, tune.replace('.s(', '.sound(')],
    'c2*2 and c2!2 for c2 c2': ['note("[c2 c2] [c2 c2]").s("saw")', 'note("c2*2 [c2!2]").s("saw")'],
    'bars joined with .slow': [tune, tune.replace('<', '').replace('>")', '").slow(3)')],
    'a chord in two voices': ['$: note("<[c4,e4,g4] [a3,c4]>").s("saw")', '$: note("<c4 a3>").s("saw")\n$: note("<[e4,g4] c4>").s("square")'],
    'steps of a scale': ['note("c4 e4 g4 c5").s("saw")', 'n("0 2 4 7").scale("C4:major").s("saw")'],
    'a melody that is moved up': ['note("c4 e4").s("saw")', 'note("c3 e3").add(note(12)).s("saw")'],
    'an octave as a control': ['note("c4 e4").s("saw")', 'note("c3 e3").s("saw").octave(1)'],
    'a pitch in hertz': ['note("a4 c4").s("saw")', 'freq("440 262").s("saw")'],
    'twice as long, played half': ['note("c4 - e4 -").s("saw")', 'note("c4 e4").s("saw").clip(.5)'],
    'tempo in another way': ['setcpm(90/4)\ns("bd")', 'setcps(0.375)\ns("bd")'],
    'the full name of a drum': [beat, '$: s("<[RolandTR909_bd - tr909_sd -] [[RolandTR909_bd,RolandTR909_hh] RolandTR909_hh]>")'.replace('tr909_sd', 'RolandTR909_sd')],
    'another drum machine': [beat, beat.replace('RolandTR909', 'LinnDrum')],
    'a drum has no length': [beat, beat.replace('[bd - sd -]', '[[bd -] sd]')],
    'drums in two voices': [beat, '$: s("<[bd - sd -] bd>").bank("RolandTR909")\n$: s("<- hh*2>").bank("RolandTR808")'],
    'a silent voice more': [tune, `${tune}\n$: note("c5*8").s("saw").gain(0)`],
  };
  for (const [name, [one, other]] of Object.entries(SAME)) {
    it(name, async () => {
      const found = await compare(one, other);
      assert.deepEqual([found.same, found.what, found.lines], [true, null, []]);
      assert.equal((await compare(other, one)).same, true, 'and the other way round');
    });
  }

  it('every control of the sound', async () => {
    const CONTROLS = `lpf(300) hpf(200) bpf(900) lpq(8) lpenv(4) lpa(.1) lpd(.2) lps(.3) lpr(.1) ftype("ladder") vowel("a") attack(.01) decay(.1)
      sustain(.5) release(.3) adsr(".1:.1:.5:.2") gain(.3) gain("1 .5") velocity(.7) postgain(1.5) room(.4) roomsize(4) roomlp(3000) delay(.3) delaytime(.2)
      delayfeedback(.4) pan(.2) pan(sine) jux(rev) orbit(2) shape(.3) distort(.4) crush(6) coarse(2) phaser(2) vib(4) vibmod(.2) fm(2) fmh(1.5) fmdecay(.1)
      detune(.2) unison(3) spread(.5) noise(.1) penv(2) pdecay(.1) tremolosync(4) compressor(-20) duckorbit(1) clip(.8) legato(.5) color("red") lpf(sine.range(200, 2000).slow(4))
      s("supersaw") s("gm_epiano1") s("piano") s("gm_epiano1:2") n(1)`.split(/\s+(?=[a-z]+\()/);
    assert.ok(CONTROLS.length > 50);
    for (const control of CONTROLS) {
      if (control === 'jux(rev)') continue; // plays the notes twice, once backwards: that is a change
      const found = await compare(tune, `${tune}.${control}`);
      assert.deepEqual([found.same, found.lines], [true, []], control);
    }
    assert.equal((await compare(tune, `${tune}.jux(rev)`)).same, false);
    for (const control of ['speed(1.2)', 'cut(1)', 'begin(.1)', 'bank("AkaiLinn")']) {
      assert.equal((await compare(beat, `${beat}.${control}`)).same, true, control);
    }
  });

  it('but these controls of the sound do change the song', async () => {
    assert.equal((await compare('note("c4").s("saw")', 'note("c4").s("saw").octave(-1)')).lines[0], 'voice 1: all 4 notes are 12 semitones too low');
    assert.equal((await compare('note("c4").s("piano")', 'note("c4").s("piano").speed(2)')).changed, 4);
    assert.equal((await compare('note("c4").s("saw")', 'note("c4").s("saw").clip(0)')).silent, 4);
    assert.equal((await compare('s("bd")', 's("bd").speed(0)')).silent, 4);
    assert.equal((await compare('note("c4").s("saw")', 'note("c4").s("saw").bank("RolandTR909")')).silent, 4);
  });
});

describe('what is said about a difference', () => {
  /** Notes from "0 c4 1/16, …": begin in bars, pitch or drum, length. */
  const PITCH = { c4: 60, d4: 62, e4: 64, f4: 65, g4: 67 };
  const song = (text, cps = 0.5, voice = 1) => ({
    cps,
    notes: text.split(', ').filter(Boolean).map((one) => {
      const [begin, what, length = 1 / 16] = one.split(' ');
      const pitch = PITCH[what] ?? null;
      const at = Number(begin) * 3840;
      return { begin: `${at}/3840`, end: `${at + length * 3840}/3840`, voice, pitch, sound: pitch ? 'piano' : what, controls: {} };
    }),
  });
  const say = (one, other, bars = 4) => compareNotes(song(one), song(other), { bars }).lines;

  it('names the voice, the bar and the step, from 1 on', () => {
    assert.deepEqual(say('2.25 e4, 2.5 bd', '2.25 f4, 2.5 sd'), [
      'voice 1, bar 3, step 5: e4 became f4',
      'voice 1, bar 3, step 9: bd became sd',
    ]);
    assert.deepEqual(say('0 e4, 0.5 g4', '0 e4, 0.5625 g4, 3.9375 c4'), [
      'voice 1, bar 1, step 9: g4 has moved to bar 1, step 10',
      'voice 1, bar 4, step 16: c4 is too much',
    ]);
    assert.deepEqual(say('0 e4 0.25', '0 e4 0.0625'), ['voice 1, bar 1, step 1: e4 lasts 1 step instead of 4 steps']);
    assert.deepEqual(say('0.03125 e4', ''), ['voice 1, bar 1, step 1.5: e4 is missing']);
  });

  it('is short when it happens to a whole voice', () => {
    const scale = '0 c4, 0.25 d4, 0.5 e4, 0.75 f4';
    assert.deepEqual(say(scale, '0.0625 c4, 0.3125 d4, 0.5625 e4, 0.8125 f4'), ['voice 1: all 4 notes are 1 step too late']);
    assert.deepEqual(say('0 c4, 0.25 d4, 0.5 c4, 0.75 d4', '0 d4, 0.25 e4, 0.5 d4, 0.75 e4'), ['voice 1: all 4 notes are 2 semitones too high']);
    assert.deepEqual(say(scale, ''), ['voice 1: all 4 notes are missing']);
    assert.deepEqual(say(scale, scale.split(', ').map((note) => `${note} 0.125`).join(', ')), ['voice 1: all 4 notes last 2 steps instead of 1 step']);
  });

  it('explains it in the fewest words', () => {
    const melody = compareNotes(song('0 c4, 0.0625 d4, 0.125 e4, 0.1875 f4'), song('0.0625 c4, 0.125 d4, 0.1875 e4, 0.25 f4'), { bars: 1 });
    assert.deepEqual([melody.moved, melody.count], [4, 4], 'one step late, not three other notes');
    const chord = compareNotes(song('0 c4, 0 e4, 0 g4'), song('0 c4, 0 f4, 0 g4'), { bars: 1 });
    assert.deepEqual([chord.changed, chord.count], [1, 1]);
  });

  it('tells the model when a voice of many bars is played as one, and nothing else about this voice', async () => {
    const four = '$: note("<c4 d4 e4 f4>").s("saw")\n$: note("<[c2 c2 g2 c2] g2>").s("saw")';
    for (const [wrong, n] of [[four.replace('<c4 d4 e4 f4>', 'c4 d4 e4 f4'), 16], [four.replace('<c4 d4 e4 f4>', '<c4 d4 e4 f4>/4'), 1]]) {
      const { lines } = await compare(four, wrong);
      assert.equal(lines.length, 1, lines.join('\n'));
      assert.match(lines[0], new RegExp(`^voice 1: ${n} notes instead of 4\\. One text in quotes is ONE bar, however long`));
    }
  });

  it('counts for people, and says the tempo', () => {
    const what = (one, other, options) => compareNotes(one, other, { bars: 4, ...options }).what;
    assert.equal(what(song('0 c4'), song('0 c4')), null);
    assert.equal(what(song('0 c4'), song('0 d4')), '1 note');
    assert.equal(what(song('0 c4, 1 d4'), song('', 0.6)), '2 notes and the tempo');
    assert.equal(what(song('0 c4', null), song('0 c4', null)), null);
    assert.equal(what(song('0 c4', null), song('0 c4', 0.5)), 'the tempo');
    assert.equal(what(song('0 c4', 0.5), song('0 c4', 0.5000001)), null);
  });

  it('is at most twelve lines for the model', () => {
    const lines = Array.from({ length: 21 }, (_, i) => `line ${i}`);
    assert.equal(listed(lines).split('\n').length, 13);
    assert.match(listed(lines), /- line 11\n- and 9 more$/);
    assert.equal(listed(lines.slice(0, 12)).split('\n').length, 12);
  });

  it('is there at once, for as many notes as the sandbox gives back', () => {
    const many = (what, shift) => ({ cps: 1, notes: Array.from({ length: 10_000 }, (_, i) => ({ begin: `${i + shift}/160`, end: `${i + shift + 1}/160`, voice: 1, pitch: what(i), sound: 'piano', controls: {} })) });
    for (const [one, other] of [[many(() => 60, 0), many(() => 60, 0.5)], [many((i) => 40 + (i % 40), 0), many((i) => 41 + (i % 40), 0)], [many(() => 60, 0), many(() => 61, 1)]]) {
      const start = performance.now();
      assert.equal(compareNotes(one, other, { bars: 99 }).same, false);
      assert.ok(performance.now() - start < 10_000, `${performance.now() - start} ms`);
    }
  });

  it('knows the sounds of the page', () => {
    for (const [sound, bank] of [['piano'], ['bd'], ['bd', 'RolandTR909'], ['rolandtr808_oh'], ['gm_pad_warm'], ['supersaw'], [null]]) assert.ok(pageHas(sound, bank), `${sound} ${bank}`);
    for (const [sound, bank] of [['ride', 'RolandTR909'], ['cb', 'RolandTR909'], ['crash'], ['gm_electric_bass'], ['-'], ['bd', 'nothing']]) assert.ok(!pageHas(sound, bank), `${sound} ${bank}`);
  });
});
