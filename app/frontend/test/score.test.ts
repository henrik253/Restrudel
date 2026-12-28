// score.test.ts — what the converter sends becomes a song the page can draw
// and follow. The results in fixtures/ are real ones; their code is read by the
// real Strudel engine.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { writeSong } from '../../backend/src/codegen/write.mjs';
import type { NoteEvent } from '../src/protocol.ts';
import { beatOf, drawn, drumOf, pitchOf, played, secondOf, written, type Score } from '../src/sketch/score.ts';
import { strudel } from './strudel.ts';

interface Result { code: string; tempoBpm: number; events: NoteEvent[] }
const RESULTS: Record<string, Result> = JSON.parse(readFileSync(new URL('./fixtures/results.json', import.meta.url), 'utf8'));

const read = async (code: string): Promise<Score | null> => {
  const { pattern, cps } = await strudel(code);
  return written(pattern, code, cps);
};
/** The text a note points to. */
const wordsOf = (s: Score, note: number[]) => note.slice(6).map((i) => s.code.slice(s.spots[2 * i], s.spots[2 * i + 1]));
const tone = (onset: number, pitch: number, more: Partial<NoteEvent> = {}): NoteEvent => (
  { onset, duration: 0.2, pitch, velocity: 100, channel: 'pitched', ...more });

describe('names of notes', () => {
  it('reads what Strudel reads', () => {
    for (const [name, midi] of [['c4', 60], ['A4', 69], ['eb3', 51], ['f#2', 42], ['cs5', 73], ['c', 48], ['bb-1', 10], ['60', 60], [61, 61]] as const) {
      assert.equal(pitchOf(name), midi, String(name));
    }
    for (const nothing of ['h2', '~', '', 'piano', undefined, null, Number.NaN]) assert.equal(pitchOf(nothing), null, String(nothing));
  });

  it('knows the drums of the General MIDI kit', () => {
    assert.deepEqual([36, 38, 42, 46, 39, 37, 45, 49, 70].map(drumOf), [-1, -2, -3, -4, -5, -6, -7, -8, -6]);
  });
});

describe('played: the recording', () => {
  it('has a loop as long as the marked part, at a tempo near the real one', () => {
    for (const [sec, tempo, bars] of [[8, 120, 4], [7.3, 122, 4], [10, 72, 3], [3, 60, 1]]) {
      const s = played([], sec, tempo);
      assert.equal(s.bars, bars);
      assert.ok(Math.abs((s.bars * s.beat * 60) / s.bpm - sec) < 1e-9);
      assert.ok(Math.abs(s.bpm / tempo - 1) < 0.34);
    }
  });

  it('keeps every note at its own moment, on the grid or not', () => {
    const { events, tempoBpm } = RESULTS.elise;
    const shifted = events.map((e, i) => ({ ...e, onset: e.onset + (i % 3) * 0.013 }));
    const s = played(shifted, 10, tempoBpm);
    const seconds = s.notes.map(([at]) => ((at / 100) * 60) / s.bpm);
    const wanted = shifted.map((e) => e.onset).sort((a, b) => a - b);
    assert.equal(seconds.length, wanted.length);
    seconds.forEach((t, i) => assert.ok(Math.abs(t - wanted[i]) < 0.005, `${t} is not ${wanted[i]}`));
  });

  it('leaves out what begins after the part', () => {
    assert.equal(played([tone(1, 60), tone(7.99, 62), tone(8, 64)], 8, 120).notes.length, 2);
  });

  it('turns the keys of the drum kit into drums, with a voice of their own', () => {
    const s = played([tone(0, 36, { channel: 'drums' }), tone(0, 36), tone(1, 49, { channel: 'drums' })], 4, 120);
    assert.deepEqual(s.notes.map((n) => [n[2], n[5]]), [[-1, 3], [36, 0], [-8, 3]]);
  });
});

describe('melody and bass', () => {
  it('follows the line on top, never two notes at once', () => {
    const { events, tempoBpm } = RESULTS.elise;
    const s = played(events, 10, tempoBpm);
    const melody = s.notes.filter((n) => n[4]);
    assert.equal(new Set(melody.map(([at]) => at)).size, melody.length);
    // E D# E D# E B D C A: the first bar and a half of Für Elise
    assert.deepEqual(melody.slice(0, 9).map((n) => n[2]), [76, 75, 76, 75, 76, 71, 74, 72, 69]);
  });

  it('calls the lowest tone of a chord the bass, also when the fingers come down one after another', () => {
    const s = played([tone(0, 48), tone(0.02, 64), tone(0.028, 72)], 4, 60);
    assert.deepEqual(s.notes.map((n) => n[5]), [2, 1, 0]);
  });
});

describe('drawn: the picture', () => {
  it('is the same for notes that are a little early or late', () => {
    for (const { events, tempoBpm } of Object.values(RESULTS)) {
      const sixteenth = 60 / tempoBpm / 4;
      const loose = events.map((e, i) => ({ ...e, onset: Math.max(0, e.onset + [0.3, -0.3, 0][i % 3] * sixteenth) }));
      assert.deepEqual(drawn(loose, tempoBpm), drawn(events, tempoBpm));
    }
  });

  it('counts two hits of one drum on one place of the grid once, the louder one', () => {
    const hits = [tone(0, 36, { channel: 'drums', velocity: 40 }), tone(0.02, 36, { channel: 'drums', velocity: 90 }), tone(0.03, 36, { channel: 'drums', velocity: 60 })];
    assert.deepEqual(drawn(hits, 120).notes.map((n) => [n[0], n[3]]), [[0, 71]]);
  });

  it('has whole bars, and at least one', () => {
    assert.equal(drawn([tone(0, 60)], 120).bars, 1);
    assert.equal(drawn([tone(1.8, 60)], 120).bars, 1);
    assert.equal(drawn([tone(2.1, 60)], 120).bars, 2);
    assert.equal(drawn([], 120).bars, 1);
  });

  it('stands on the grid of the code, which has its own beginning and its own steps', () => {
    const at = (events: NoteEvent[], grid: Parameters<typeof drawn>[2]) => drawn(events, 120, grid).notes.map((n) => n[0]);
    // The part begins 0.1 s before the code. Three notes in the first beat, and one in the second bar.
    const thirds = [0, 1 / 6, 2 / 6, 2].map((t, i) => tone(0.1 + t, 60 + i));
    assert.deepEqual(at(thirds, { offsetSec: 0.1, stepsPerBar: 12 }), [0, 33, 67, 400]);
    assert.equal(drawn(thirds, 120, { offsetSec: 0.1, stepsPerBar: 12 }).bars, 2);
    assert.deepEqual(at(thirds, {}), [25, 50, 75, 425], 'an answer from before: sixteenths, from the beginning of the part');
    // Or it begins between two beats: then the code has begun before it. Nothing stands before the code.
    assert.deepEqual(at([tone(0, 60), tone(0.4, 62)], { offsetSec: -0.1 }), [25, 100]);
    assert.deepEqual(at([tone(0, 60), tone(0.6, 62)], { offsetSec: 0.1 }), [0, 100]);
  });
});

describe('the same place in the recording and in the code', () => {
  const eight = { drawn: { bpm: 120 }, heard: { bars: 4, beat: 4, bpm: 120 } }; // seconds
  const late = { ...eight, start: 0.5 };

  it('is counted from where the code begins', () => {
    assert.deepEqual([0, 0.5, 2.5].map((second) => beatOf(late, second)), [-1, 0, 4]);
    assert.deepEqual([0, 4].map((beat) => secondOf(late, beat)), [0.5, 2.5]);
    assert.deepEqual([0, 2].map((second) => beatOf({ ...eight, start: -0.25 }, second)), [0.5, 4.5]);
    assert.deepEqual([beatOf(eight, 2), secondOf(eight, 4)], [4, 2], 'an answer from before begins with the part');
  });

  it('is always one that the part has', () => {
    assert.equal(secondOf(late, 16), 0.5, 'the code is longer than the rest of the part, so that has begun again');
    assert.equal(secondOf({ ...eight, start: -0.25 }, 0), 0);
  });
});

describe('written: the code', () => {
  it('finds the notes the converter has written, and where each one stands', async () => {
    for (const [id, { code, events }] of Object.entries(RESULTS)) {
      const s = (await read(code))!;
      const names = events.map((e) => (e.channel === 'drums' ? drumOf(e.pitch) : e.pitch));
      const known = new Set(names);
      assert.ok(s.notes.every((n) => known.has(n[2])), `${id}: a note nobody has played`);
      for (const n of s.notes) {
        const [word, ...more] = wordsOf(s, n);
        assert.equal(more.length, 0);
        const p = pitchOf(word)!;
        assert.ok(p === n[2] || drumOf(p) === n[2], `${id}: ${n[2]} points to ${word}`);
      }
    }
  });

  it('finds every note in the text of our own program too, however it was written', async () => {
    for (const [id, { events, tempoBpm }] of Object.entries(RESULTS)) {
      const { code, bars } = writeSong(events, { bpm: tempoBpm, start: 0, steps: 16 });
      const s = (await read(code))!;
      assert.equal(s.bars, bars, id);
      assert.equal(s.notes.length, events.length, `${id}: every note is there once`);
      for (const n of s.notes) {
        const [word, ...more] = wordsOf(s, n);
        assert.equal(more.length, 0);
        assert.ok(pitchOf(word) === n[2] || /^[a-z]{2,3}$/.test(word), `${id}: ${n[2]} points to ${word}`);
      }
    }
    // Four times the same, a bar that comes again, a chord with a rhythm of its own, and a note over the bar line.
    const s = (await read('$: s("<bd*4!3 ~>")\n$: note("<[a3,c4]>").struct("x ~ x x")\n$: note("<[e4@3 g4@5]@2 c5!2>").clip(.5)'))!;
    const where = (pitch: number) => new Set(s.notes.filter((n) => n[2] === pitch).flatMap((n) => wordsOf(s, n)));
    assert.deepEqual([-1, 57, 60, 64, 67, 72].map((p) => [...where(p)]), [['bd'], ['a3'], ['c4'], ['e4'], ['g4'], ['c5']]);
    assert.deepEqual([s.bars, s.notes.filter((n) => n[2] === -1).length, s.notes.find((n) => n[2] === 67)![1]], [4, 12, 250]);
  });

  it('knows the tempo and the length of a round', async () => {
    const length = async (code: string) => (await read(code))!.bars;
    assert.equal((await read(RESULTS.elise.code))!.bpm, 72);
    assert.equal((await read(RESULTS.elise.code))!.bars, 3);
    assert.equal(await length('note("c e g")'), 1);
    assert.equal(await length('note("<c e g>").stack(s("<bd sd>"))'), 6);
    assert.equal(await length('note("c e g b").slow(4)'), 4);
    assert.equal(await length('note("c").gain(rand)'), 16); // never the same again: as far as we look
  });

  it('understands what a visitor or the language model may write', async () => {
    const s = (await read('setcpm(30)\nstack(\n  s("bd ~ sd ~").bank("RolandTR909"),\n  s("hh*4").gain(.4),\n  n("0 2 4").scale("C4:major").s("sawtooth").lpf(800).clip(.5)\n)'))!;
    assert.equal(s.bpm, 120);
    const by = (p: number) => s.notes.filter((n) => n[2] === p);
    assert.deepEqual([by(-1).length, by(-2).length, by(-3).length], [1, 1, 4]);
    assert.deepEqual([60, 64, 67].map((p) => by(p).length), [1, 1, 1]);
    assert.deepEqual(by(-3).map((n) => n[3]), [40, 40, 40, 40]);
    assert.equal(by(60)[0][1], 67); // a third of the bar, half of it sounds
    assert.deepEqual(wordsOf(s, by(-3)[0]), ['hh']);
    assert.deepEqual(wordsOf(s, by(64)[0]), ['2']);
  });

  it('gives places that do not overlap, in the order of the code', async () => {
    for (const { code } of Object.values(RESULTS)) {
      const { spots } = (await read(code))!;
      spots.forEach((x, i) => assert.ok(i === 0 || x >= spots[i - 1]));
    }
  });

  it('has nothing to say about silence', async () => {
    assert.equal(await read('silence'), null);
    assert.equal(await read('note("~ ~")'), null);
  });
});

describe('the page can draw and write them', async () => {
  // music.js belongs to a page: it listens whether the phone was locked
  (globalThis as { document?: unknown }).document = new EventTarget();
  const { song, dance } = await import('../src/sketch/music.js');
  const { look } = await import('../src/sketch/look.js');
  const { parts, poem } = await import('../src/sketch/verse.js');
  const { SONGS } = await import('../src/sketch/examples.js');
  type Piece = [text: string, note: number, changed?: boolean];
  const linesOf = (s: object): string[] => poem(s).map((line: Piece[]) => line.map(([text]) => text).join(''));

  for (const [id, { code, events, tempoBpm }] of Object.entries(RESULTS)) {
    it(`draws ${id}, and the recording and the code share the drawing`, async () => {
      const picture = { ...look(drawn(events, tempoBpm)), id };
      const heard = song({ ...played(events, 10, tempoBpm), id: `${id} played`, title: id, look: picture }, { rounds: 3 });
      const read_ = song({ ...(await read(code))!, id: `${id} written`, title: id, look: picture }, { rounds: 3 });
      assert.equal(heard.look, picture);
      assert.equal(read_.look, picture);
      assert.ok(Math.abs(heard.round - 10) < 1e-9);
      const rings = new Float32Array(1024);
      for (const s of [heard, read_]) {
        for (const t of [0, 1.3, 9.9, 21]) assert.ok(Number.isFinite(dance(s, t, rings).fold));
        assert.ok(rings.every(Number.isFinite));
      }
      // written on the page, the code is still the same text
      assert.equal(parts(read_).map(([text]: [string]) => text).join(''), code);
      // and in the large view, line by line, nothing is lost and no line is too long to read
      const lines = linesOf(read_);
      assert.equal(lines.join('').replace(/\s/g, ''), code.replace(/\s/g, ''));
      assert.deepEqual(lines.filter((line) => line.trim().length > 38), []);
      const notes = poem(read_).flat().map(([, note]: Piece) => note).filter((note: number) => note >= 0);
      assert.deepEqual(notes, read_.spots.filter((_: number, i: number) => i % 2).map((_: number, i: number) => i));
    });
  }

  // Not even the hall and the hiss of the instrument: the converter hears the sample
  // recording, and other noise can become other notes.
  it('leaves nothing to chance, so the same song is always the same drawing', () => {
    const folder = new URL('../src/sketch/', import.meta.url);
    for (const file of readdirSync(folder)) assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /Math\.random/, file);
  });

  it('breaks a long line after a bar, or at a gap, and before a function', () => {
    const bars = '[a2 b2 c3 d3 e3 f3 g3] [a3 b3] [a2 b2 c3 d3 e3 f3 g3 a3 b3 c4 d4 e4 f4 g4 a4 b4]';
    const calls = '.sound("sawtooth").lpf(800).release(.2).room(.3)';
    assert.deepEqual(linesOf({ code: `$: note(\`<\n    ${bars}>\`)\n\n  ${calls}`, spots: [] }).map((line) => line.trim()), [
      '$: note(`<',
      '[a2 b2 c3 d3 e3 f3 g3]',
      '[a3 b3]',
      '[a2 b2 c3 d3 e3 f3 g3 a3 b3 c4 d4 e4',
      'f4 g4 a4 b4]>`)',
      '.sound("sawtooth").lpf(800)',
      '.release(.2).room(.3)',
    ]);
    assert.deepEqual(linesOf({ code: 's("bd - sd - bd bd sd - bd - sd - bd bd sd -")', spots: [] }).map((line) => line.trim()), [
      's("bd - sd - bd bd sd - bd - sd - bd',
      'bd sd -")',
    ]);
  });

  it('leaves the lines of the examples as they are', () => {
    for (const id of Object.keys(SONGS)) {
      const s = song(id);
      assert.deepEqual(linesOf(s), s.code.split('\n').map((line: string) => line.trim()).filter(Boolean), id);
    }
  });
});
