// write.test.mjs — our own writer: does the code play the notes that were heard, each at its place and as
// long as it was, and would somebody like to read it? The real engine reads every code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { BANK, drumFor, soundFor } from '../src/codegen/sounds.mjs';
import { voicesOf, writeSong } from '../src/codegen/write.mjs';
import { fitGrid, stepOf } from '../src/score/grid.mjs';
import { pageHas } from '../src/score/notes.mjs';
import { agreement, dice, generated, heard, played, roughly } from './clips.mjs';
import { findDataGenDir, hear } from './helpers.mjs';
import { band, longest, piano } from './songs.mjs';

const skip = findDataGenDir() ? false : 'data_gen node_modules not installed';
const SIXTEENTHS = { bpm: 120, start: 0, steps: 16 }; // a step lasts 125 ms
const STEP = 0.125;

/** Notes of one instrument: [step, pitch or pitches, length in steps] */
const notes = (rows, { program = 0, second = STEP } = {}) =>
  rows.flatMap(([step, pitches, long = 1]) =>
    [pitches].flat().map((pitch) => ({
      onset: step * second,
      duration: long * second,
      pitch,
      velocity: 96,
      channel: 'pitched',
      program,
    })),
  );
const hits = (rows, second = STEP) =>
  rows.flatMap(([step, pitches]) =>
    [pitches].flat().map((pitch) => ({
      onset: step * second,
      duration: 0.05,
      pitch,
      velocity: 96,
      channel: 'drums',
    })),
  );
const every = (by, until, row) => Array.from({ length: Math.ceil(until / by) }, (_, i) => row(i * by, i));

/** What a code plays, as [step, pitch or drum, length in steps]. `rounds` of all its bars, one after the other. */
async function plays({ code, bars }, { steps = 16, rounds = 1 } = {}) {
  const { notes: all, cps } = await hear(code, rounds * bars);
  const at = (time) => time.split('/').reduce((above, below) => above / below) * steps;
  const near = (x) => Math.round(1000 * x) / 1000;
  const list = all.map((n) => [
    near(at(n.begin)),
    n.pitch ?? n.sound,
    n.pitch === null ? null : near((at(n.end) - at(n.begin)) * (n.controls.clip ?? 1)),
  ]);
  return Object.assign(
    list.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)),
    { cps },
  );
}
const text = (events, grid = SIXTEENTHS) => writeSong(events, grid).code;
const lengths = async (events, grid = SIXTEENTHS) =>
  (await plays(writeSong(events, grid), grid)).map(([, , long]) => long);

describe('the notes', { skip }, () => {
  for (const [name, { bpm, events }] of Object.entries({ band, piano, longest })) {
    it(`are all there, once, and come again after the last bar: ${name}`, async () => {
      const grid = { bpm, start: 0, steps: 16 };
      const song = writeSong(events, grid);
      const wanted = new Set(
        voicesOf(events).flatMap((voice, i) =>
          voice.events.map(
            (e) => `${stepOf(grid, e.onset)} ${voice.isDrums ? drumFor(e.pitch) : e.pitch} ${voice.isDrums ? '' : i}`,
          ),
        ),
      );
      const heard = await plays(song, { rounds: 2 });
      assert.equal(heard.cps, bpm / 240);
      const size = 16 * song.bars;
      const round = (from) =>
        heard.filter(([step]) => step >= from && step < from + size).map(([step, what]) => `${step - from} ${what}`);
      assert.deepEqual(round(0).sort(), [...wanted].map((note) => note.replace(/ \d*$/, '')).sort());
      assert.deepEqual(round(size), round(0));
    });
  }

  it('begin where the song begins, and not with the clip', async () => {
    const events = notes([
      [0, 60],
      [4, 64],
      [8, 67],
      [12, 72],
    ]).map((e) => ({ ...e, onset: e.onset + 0.04 }));
    const places = async (start) => (await plays(writeSong(events, { ...SIXTEENTHS, start }))).map(([step]) => step);
    assert.deepEqual(await places(0.04), [0, 4, 8, 12]);
    assert.deepEqual(await places(-0.46), [4, 8, 12, 16], 'it was cut a beat too late');
  });

  it('may stand on thirds, and on fine steps', async () => {
    const thirds = notes(
      every(1, 24, (step) => [step, 60 + (step % 3), 0.9]),
      { second: 1 / 6 },
    );
    const three = writeSong(thirds, { bpm: 120, start: 0, steps: 12 });
    assert.deepEqual(
      (await plays(three, { steps: 12 })).map(([step]) => step),
      every(1, 24, (step) => step),
    );
    assert.match(three.code, /note\("\[c4 c#4 d4\]\*4"\)/);
    const roll = hits([[0, 38], [16, 38], ...every(1, 8, (step) => [24 + step, 38])], 0.0625);
    const fine = writeSong(roll, { bpm: 120, start: 0, steps: 32 });
    assert.deepEqual(
      (await plays(fine, { steps: 32 })).map(([step]) => step),
      [0, 16, 24, 25, 26, 27, 28, 29, 30, 31],
    );
  });

  it('have the tempo in front, also one with a digit behind the point', async () => {
    const song = writeSong(notes([[0, 60]]), { ...SIXTEENTHS, bpm: 117.5 });
    assert.match(song.code, /^setcpm\(117\.5\/4\)\n\n\$: /);
    assert.equal((await plays(song)).cps, 117.5 / 240);
  });

  it('that were heard twice at the same time are one, and the longer one', async () => {
    const twice = [...notes([[0, 60, 2]]), ...notes([[0, 60, 6]]).map((e) => ({ ...e, onset: 0.01 }))];
    assert.deepEqual(await plays(writeSong(twice, SIXTEENTHS)), Object.assign([[0, 60, 6]], { cps: 0.5 }));
  });
});

describe('how long a note lasts', { skip }, () => {
  it('is how long it was heard', async () => {
    const events = notes([
      [0, 60, 3],
      [4, 62, 1],
      [6, 64, 2],
      [8, 65, 8],
    ]);
    assert.deepEqual(await lengths(events), [3, 1, 2, 8]);
  });

  it('is not until the next note, when it was short', async () => {
    const short = notes(every(4, 32, (step, i) => [step, 40 + i, 1]));
    assert.deepEqual(await lengths(short), Array(8).fill(1));
    assert.match(text(short), /\.clip\(\.25\)\.sound/);
    assert.deepEqual(await lengths(notes(every(4, 32, (step, i) => [step, 40 + i, 2]))), Array(8).fill(2));
  });

  it('is until the next note, when there was hardly a gap', async () => {
    const events = notes(every(4, 32, (step, i) => [step, 40 + i, 3.6]));
    assert.deepEqual(await lengths(events), Array(8).fill(4));
    assert.doesNotMatch(text(events), /[@~]|clip/);
    // Two notes one after the other, then a pause, with the lengths that were heard.
    const heard = [1.66, 1.75, 1.66, 1.93, 2.21, 1.66, 1.66, 2.3, 2.48, 1.93, 2.48, 1.84, 1.75, 1.75];
    const pairs = heard.map((long, i) => [8 * (i >> 1) + 2 * (i % 2), i % 2 ? 61 : 57, long]);
    assert.doesNotMatch(
      text(notes([[-6, 61, 1.93], ...pairs].map(([step, ...note]) => [step + 8, ...note]))),
      /stack|clip/,
    );
  });

  it('is short for a whole voice of short notes, also when the gaps are as small as a mistake', async () => {
    const random = dice(4);
    const played = (count) => notes(every(1, count, (step) => [step, 45, 0.6 + 0.3 * (random() - 0.5)]));
    assert.match(text(played(32)), /^\$: note\("a2\*16"\)\.clip\(\.6\)/m, 'thirty-two times is no accident');
    assert.deepEqual(
      await lengths(
        notes([
          [0, 45, 4],
          [4, 47, 0.6],
          [5, 48, 3],
          [12, 45, 4],
        ]),
      ),
      [4, 1, 3, 4],
      'once it is',
    );
  });

  it('is the same for notes in the same rhythm, however roughly they were heard', async () => {
    const random = dice(1);
    const rough = notes(every(4, 64, (step, i) => [step, 40 + (i % 5), 2 + random() - 0.5]));
    assert.deepEqual(await lengths(rough), Array(16).fill(2));
    const different = notes(every(8, 72, (step, i) => [step, 40 + i, i % 2 ? 1 : 6]));
    assert.deepEqual(await lengths(different), [6, 1, 6, 1, 6, 1, 6, 1, 6], 'but not for those that really differ');
  });

  it('is one for a chord, when its tones end nearly together', async () => {
    const chord = [57, 60, 64].flatMap((pitch, i) =>
      notes([
        [0, pitch, 6 + 0.3 * i],
        [8, pitch, 6 - 0.3 * i],
      ]),
    );
    assert.match(text(chord), /note\("\[a3,c4,e4\]\*2"\)\.clip\(\.75\)/);
    const oneLetGo = notes(
      [0, 8].flatMap((step) => [
        [step, 57, 5],
        [step, [60, 64], 8],
      ]),
    );
    assert.match(text(oneLetGo), /note\("\[a3,c4,e4\] \[a3,c4,e4\]"\)\s+\.sound/, 'as long as most of them');
  });

  it('goes over the bar line when it was long there, and ends at it when it was not', async () => {
    const over = await plays(
      writeSong(
        notes([
          [0, 60, 4],
          [12, 62, 12],
          [24, 64, 8],
        ]),
        SIXTEENTHS,
      ),
    );
    assert.deepEqual(
      over,
      Object.assign(
        [
          [0, 60, 4],
          [12, 62, 12],
          [24, 64, 8],
        ],
        { cps: 0.5 },
      ),
    );
    const nearly = writeSong(
      notes([
        [0, 60, 8],
        [8, 62, 9.8],
        [20, 64, 4],
        [24, 65, 8],
      ]),
      SIXTEENTHS,
    );
    assert.deepEqual(
      (await plays(nearly)).map(([, , long]) => long),
      [8, 8, 4, 8],
    );
    assert.doesNotMatch(nearly.code, /@2>|\]@2/, 'and the two bars are written one by one');
  });

  it('may be the whole song', async () => {
    const drone = [
      ...notes([[0, [48, 55], 64.3]]),
      ...hits([
        [0, 36],
        [8, 36],
      ]),
    ];
    const song = writeSong(drone, SIXTEENTHS);
    assert.equal(song.bars, 4, 'nothing begins in the last three bars, but it still sounds there');
    assert.match(song.code, /note\("<\[c3,g3\]@4>"\)/);
    assert.equal(
      writeSong(notes([[0, 48, 20]]), SIXTEENTHS).bars,
      1,
      'but a note that only fades away needs no second bar',
    );
  });

  it('is as usual when the clip has cut it off', async () => {
    const cut = notes([...every(4, 28, (step, i) => [step, 40 + i, 4]), [28, 60, 0.4]]);
    assert.deepEqual(await lengths(cut), Array(8).fill(4));
    const pads = notes([
      [0, 57, 16],
      [16, 59, 2],
    ]);
    assert.deepEqual(await lengths(pads), [16, 16]);
  });
});

describe('notes that sound at the same time', { skip }, () => {
  const bass = every(16, 64, (step, i) => [step, [36, 41, 43, 36][i], 16]);
  const tune = every(2, 64, (step, i) => [step, [72, 74, 76, 77, 79][i % 5], 2]);

  it('get a second line, the low ones and the high ones, when one line would cut them', async () => {
    const song = writeSong(notes([...bass, ...tune]), SIXTEENTHS);
    assert.match(song.code, /^\$: stack\(\n {2}note\("<c2 f2 g2 c2>"\),\n {2}note\(`</m);
    assert.match(song.code, /\n\)\.sound\("piano"\)$/);
    const wanted = [...bass, ...tune].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(await plays(song), Object.assign(wanted, { cps: 0.5 }));
  });

  it('get one for the held notes, when low and high ones cannot be told apart', async () => {
    const chords = [
      [0, [60, 65, 69], 16],
      [16, [59, 62, 67], 16],
      [32, [57, 60, 64], 16],
      [48, [60, 64, 67], 16],
    ];
    const steps = [2, 5, 8, 10, 13];
    const melody = chords.flatMap(([bar], i) =>
      steps.map((step, j) => [bar + step, [62, 64, 65, 67, 66][(i + j) % 5], 2]),
    );
    const song = writeSong(notes([...chords, ...melody]), SIXTEENTHS);
    assert.match(song.code, /^\$: stack\(\n {2}note\(`<\n {4}\[c4,f4,a4\] \[b3,d4,g4\]\n/m, song.code);
    const wanted = [...chords, ...melody].flatMap(([step, pitches, long]) =>
      [pitches].flat().map((pitch) => [step, pitch, long]),
    );
    assert.deepEqual(
      await plays(song),
      Object.assign(
        wanted.sort((a, b) => a[0] - b[0] || a[1] - b[1]),
        { cps: 0.5 },
      ),
    );
  });

  it('stay in one line when that costs only a few lengths', () => {
    const oneIsHeld = notes(every(2, 32, (step, i) => [step, 60 + ((5 * i) % 12), i === 5 ? 4 : 2]));
    assert.doesNotMatch(text(oneIsHeld), /stack/);
    const { events, bpm } = piano;
    assert.doesNotMatch(text(events, { bpm, start: 0, steps: 16 }), /stack/);
  });

  it('never get more than three lines', () => {
    const random = dice(8);
    for (let i = 0; i < 5; i++) {
      const free = notes(
        every(1, 60, () => [Math.floor(60 * random()), 40 + Math.floor(40 * random()), 1 + 12 * random()]),
      );
      assert.ok(text(free).match(/note\(/g).length <= 3);
    }
  });
});

describe('drums', { skip }, () => {
  it('have a line each, and no lengths', () => {
    const four = hits(every(2, 32, (step) => [step, step % 4 ? [42] : step % 8 ? [36, 38, 42] : [36, 42]]));
    assert.equal(
      text(four),
      [
        'setcpm(120/4)',
        '',
        '$: stack(',
        '  s("bd*4"),',
        '  s("~ sd ~ sd"),',
        '  s("hh*8")',
        ').bank("RolandTR909")',
      ].join('\n'),
    );
    assert.equal(text(hits(every(4, 32, (step) => [step, 36]))), 'setcpm(120/4)\n\n$: s("bd*4").bank("RolandTR909")');
  });

  it('share a line when they are one instrument and never sound together', () => {
    const hats = every(2, 32, (step) => [step, step % 16 === 14 ? 46 : 42]);
    assert.match(text(hits(hats)), /s\("(hh ){7}oh"\)/);
    assert.match(text(hits([...hats, [14, 42]])), /stack\(/, 'here both sound once');
  });

  it('are the ones that everybody expects', () => {
    const expected = {
      35: 'bd',
      36: 'bd',
      37: 'rim',
      38: 'sd',
      39: 'cp',
      40: 'sd',
      41: 'lt',
      42: 'hh',
      43: 'lt',
      44: 'hh',
      45: 'mt',
      46: 'oh',
      47: 'mt',
      48: 'ht',
      49: 'cr',
      50: 'ht',
      51: 'rd',
      54: 'hh',
      56: 'rim',
      57: 'cr',
      59: 'rd',
    };
    for (const [number, name] of Object.entries(expected)) assert.equal(drumFor(Number(number)), name, number);
  });
});

describe('the sounds', () => {
  it('are all on the page, whatever was heard', () => {
    for (let number = 0; number < 128; number++) {
      assert.ok(pageHas(drumFor(number), BANK), `the drum ${number} is ${drumFor(number)}`);
      assert.ok(soundFor(number) && pageHas(soundFor(number)), `the instrument ${number} is ${soundFor(number)}`);
    }
    assert.ok(soundFor(undefined) && pageHas(soundFor(undefined)));
    const all = new Set(Array.from({ length: 96 }, (_, program) => soundFor(program)));
    assert.ok(all.size > 90, `${all.size} different ones`);
  });

  it('are the ones from which a model learns this instrument', () => {
    const { synths, recorded } = JSON.parse(
      readFileSync(new URL('../../../data_gen/instruments.json', import.meta.url), 'utf8'),
    );
    const label = { ...recorded, ...synths };
    const known = Array.from({ length: 96 }, (_, program) => program).filter((program) => soundFor(program) in label);
    assert.ok(known.length > 90, `${known.length}`);
    const same = known.filter((program) => label[soundFor(program)] === program);
    // The page has one piano and two electric ones for the first six numbers.
    assert.deepEqual(
      known.filter((program) => !same.includes(program)),
      [1, 2, 3],
    );
  });

  it('stand behind each instrument, in the order in which they begin', () => {
    const song = writeSong(
      [...hits([[0, 36]]), ...notes([[1, 40]], { program: 38 }), ...notes([[2, 60]], { program: 81 })],
      SIXTEENTHS,
    );
    assert.deepEqual(
      [...song.code.matchAll(/\.(?:sound|bank)\("(\w+)"\)/g)].map(([, name]) => name),
      [BANK, 'gm_synth_bass_1', 'sawtooth'],
    );
    assert.deepEqual(song.voices, [
      { isDrums: true, program: null, noteCount: 1 },
      { isDrums: false, program: 38, noteCount: 1 },
      { isDrums: false, program: 81, noteCount: 1 },
    ]);
  });
});

describe('the text', { skip }, () => {
  it('says a bar once that comes again', () => {
    const riff = (bar) => [
      [16 * bar, 45, 2],
      [16 * bar + 3, 48, 2],
      [16 * bar + 6, 52, 2],
    ];
    const same = text(notes([0, 1, 2, 3].flatMap(riff)));
    assert.equal(same.match(/a2/g).length, 1, same);
    const other = text(notes([...[0, 1, 2].flatMap(riff), [48, 57, 16]]));
    assert.match(other, /\]!3 a3|\]!3\s+a3/);
  });

  it('uses the same names for the black keys in all voices', () => {
    const flats = [
      ...notes([
        [0, [58, 62, 65], 8],
        [8, [51, 55, 58], 8],
      ]),
      ...notes(
        [
          [0, 34, 8],
          [8, 39, 8],
        ],
        { program: 33 },
      ),
    ];
    assert.match(text(flats), /bb3/);
    assert.doesNotMatch(text(flats), /#/);
  });

  it('is short, and fits on a phone', () => {
    for (const [name, { bpm, events }, most] of [
      ['band', band, 420],
      ['piano', piano, 210],
      ['longest', longest, 2200],
    ]) {
      const code = text(events, { bpm, start: 0, steps: 16 });
      assert.ok(code.length <= most, `${name}: ${code.length}`);
      const wide = code.split('\n').filter((line) => line.length > 48);
      assert.deepEqual(wide, [], name);
    }
  });

  it('is there in a moment, however wild the notes are', () => {
    const random = dice(5);
    const wild = Array.from({ length: 1500 }, () => ({
      onset: Math.round(1000 * random()) / 100,
      duration: Math.round(100 * random()) / 100,
      pitch: 36 + Math.floor(48 * random()),
      velocity: 96,
      channel: 'pitched',
      program: 8 * Math.floor(4 * random()),
    }));
    const took = Array.from({ length: 3 }, () => {
      const start = performance.now();
      writeSong(wild, fitGrid(wild, { said: 178 }));
      return performance.now() - start;
    });
    assert.ok(Math.min(...took) < 2000, `${Math.min(...took)} ms`);
  });
});

describe('the whole way', { skip }, () => {
  // node test/whole_way.mjs 300 measures it on many songs, and prints more.
  it('twenty songs of the generator come out as they were, however roughly they were heard', async () => {
    const scores = { begins: [], ends: [] };
    for (let seed = 41; seed <= 60; seed++) {
      const random = dice(seed);
      const bpm = 70 + 105 * random();
      const song = await generated(seed, { bpm, from: random(), seconds: 8 });
      const events = heard(song, random);
      const grid = fitGrid(events, { said: roughly(bpm) });
      const { code, bars } = writeSong(events, grid);
      const plays = await played(code, bars, grid.start);
      scores.begins.push(agreement(song, plays));
      scores.ends.push(agreement(song, plays, { ends: true }) ?? 1); // drums alone have no ends
    }
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    assert.ok(mean(scores.begins) > 0.97, `begin right: ${scores.begins.map((x) => x.toFixed(2))}`);
    assert.ok(mean(scores.ends) > 0.93, `end right too: ${scores.ends.map((x) => x.toFixed(2))}`);
  });
});
