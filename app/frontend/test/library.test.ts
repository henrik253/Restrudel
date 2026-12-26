// library.test.ts — the free pieces of the page: what the search finds, what opens, and what must not be in there.
// It reads the files that the page gets (public/library/). library/build.mjs makes them again.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { gzipSync } from 'node:zlib';

import gm from '@strudel/soundfonts/gm.mjs';
import { packed } from '../../../library/pack.mjs';
import { beatOf, library, nearly } from '../src/sketch/library.ts';
import { look } from '../src/sketch/look.js';
import { writeCode } from '../src/sketch/write.js';
import { wrongIn } from './plays.ts';

const FILES = new URL('../public/library/', import.meta.url);
const file = (name: string) => readFileSync(new URL(name, FILES), 'utf8');
const table = (name: string) => {
  const [head, ...rows] = readFileSync(new URL(`../../../library/${name}`, import.meta.url), 'utf8').trimEnd().split('\n')
    .map((l) => l.split('\t'));
  return rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
};
const fromDisk = async (name: string) => JSON.parse(file(name));
const lib = library(fromDisk);
const index = JSON.parse(file('index.json'));
/** Pieces from the whole list: the best liked is at 0, the last one at 1. */
const places = (...parts: number[]) => parts.map((part) => Math.floor(part * (index.id.length - 1)));

describe('what a visitor types', () => {
  // the words, and the piece that must come first
  const ASKED: [string, RegExp][] = [
    ['moonlight', /^Moonlight Sonata.* \| Ludwig van Beethoven$/],
    ['beeth moonl', /^Moonlight Sonata.*Adagio sostenuto/],
    ['canon in d', /^Canon in D major \| Johann Pachelbel$/],
    ['fuer elise', /^Für Elise/],
    ['for elise', /^Für Elise/],
    ['chopen', /\| Frédéric Chopin$/],
    ['tchaikovski', /\| Pyotr Ilyich Tchaikovsky$/],
    ['Tschaikowsky Schwanensee', /^Swan Lake/],
    ['raindrop', /^Prelude in D-flat major, Op\. 28 No\. 15/],
    ['op 9 no 2 chopin', /^Nocturne in E-flat major/],
    ['bwv565', /^Toccata and Fugue in D minor/],
    ["beethoven's 5th", /^Symphony No\. 5 in C minor/],
    ['mountain king', /^In the Hall of the Mountain King/],
    ['sugar plum', /^Dance of the Sugar Plum Fairy/],
    ['vivaldi winter', /^Winter \(The Four Seasons\)/],
    ['frühling vivaldi', /^Spring \(The Four Seasons\)/],
    ['turkish march', /^Rondo alla turca .* \| Wolfgang Amadeus Mozart$/],
    ['clair de lune', /^Clair de lune .* \| Claude Debussy$/],
    ['gymnopedie', /^Gymnopédie No\. 1/],
    ['the swan', /^The Swan /],
    ['wedding march', /^Wedding March .* \| Felix Mendelssohn$/],
    ['here comes the bride', /^Bridal Chorus/],
    ['stille nacht', /Stille Nacht.* \| Franz Xaver Gruber$/],
    ['entertainer', /^The Entertainer \| Scott Joplin$/],
    ['danubio azul', /^The Blue Danube/],
    ['bach prelude', /^Prelude in C major, BWV 846/],
    ['bach', /^Toccata and Fugue in D minor/],
  ];
  for (const [words, first] of ASKED)
    it(`"${words}"`, async () => {
      const { found, works, pieces } = await lib.find(words);
      assert.ok(found.length > 0 && found.length <= 7 && works >= found.length && pieces >= works);
      const { title, by } = found[0].piece;
      assert.match(`${title} | ${by}`, first);
    });

  it('finds nothing where there is nothing, and says so', async () => {
    for (const words of ['Tetris', 'Blinding Lights', 'Bohemian Rhapsody', 'Rachmaninoff', '', '  ', '?!'])
      assert.deepEqual(await lib.find(words), { found: [], works: 0, pieces: 0 }, words);
  });

  it('puts the versions of a work together, the recommended one first', async () => {
    const { found } = await lib.find('canon pachelbel');
    assert.ok(found[0].versions.length > 20);
    assert.equal(found[0].piece.id, found[0].versions[0].id);
    assert.equal(new Set(found.map((x) => x.piece.work)).size, found.length);
  });

  it('forgives one wrong letter', () => {
    for (const asked of ['chopin', 'chopen', 'chpin', 'chhopin', 'chopni', 'chop']) assert.ok(nearly(asked, 'chopin'), asked);
    for (const asked of ['chpn', 'shopan', 'tetris']) assert.ok(!nearly(asked, 'chopin'), asked);
  });

  it('answers in less than ten milliseconds for a letter', async () => {
    // the work and not the time on the clock: that would also count what other programs do on this machine
    const work = () => (process.cpuUsage().user + process.cpuUsage().system) / 1000,
      times: number[] = [];
    for (const [words] of ASKED)
      for (let n = 1; n <= words.length; n++) {
        const t = work();
        await lib.find(words.slice(0, n));
        times.push(work() - t);
      }
    times.sort((a, b) => a - b);
    assert.ok(times[times.length >> 1] < 10, `half of the letters need more than ${times[times.length >> 1].toFixed(1)} ms`);
  });
});

describe('a piece', () => {
  it('opens as a score with code, with the numbers that the index knows', async () => {
    const { found: [{ piece }] } = await lib.find('mountain king');
    const s = await lib.open(piece.id);
    assert.ok(s);
    assert.match(s.code, /^setcpm\(\d+(\.\d+)?(\/\d+(\.\d+)?)?\)\n/);
    assert.deepEqual([s.title, s.by, s.bars, s.bpm, s.beat], [piece.title, piece.by, piece.bars, piece.bpm, beatOf(piece.meter)]);
    assert.equal(s.line.length, s.notes.length);
    assert.match(s.source, new RegExp(`^https://musescore\\.com/user/\\d+/scores/${piece.id}$`));
    assert.equal(await lib.open(1), null);
  });

  it('plays exactly its notes in Strudel: sixty pieces out of the whole library', async () => {
    const all: number[] = index.id;
    for (let k = 0; k < 60; k++) {
      const s = await lib.open(all[Math.floor((k * (all.length - 1)) / 59)]);
      assert.ok(s);
      assert.equal(await wrongIn(s), '', `${s.id} ${s.title}`);
    }
  });

  it('is the figure that its notes draw', async () => {
    // when this fails, look.js has changed: node library/build.mjs makes the index again
    for (const at of places(0, 0.001, 0.01, 0.1, 0.3, 0.6, 0.99)) {
      const s = await lib.open(index.id[at]), { found } = await lib.find(`${s?.title} ${s?.by}`, 99),
        piece = found.flatMap((x) => x.versions).find((x) => x.id === index.id[at]);
      assert.ok(s && piece, `${index.id[at]} finds itself`);
      const real = look(s), { kind, p, q, e, d, hues } = piece.figure;
      assert.deepEqual([kind, p], [real.kind, real.p], s.title);
      assert.ok(hues.every((h, i) => Math.abs(h - real.hues[i]) < 1), s.title);
      [...q, ...e, ...d].forEach((x, i) => {
        const [low, high] = index.ranges[kind][i], y = [...real.a.q, ...real.a.e, ...real.a.d][i];
        assert.ok(Math.abs(x - y) <= (high - low) / 126 + 1e-3, `${s.title}: number ${i} is ${x}, not ${y}`);
      });
    }
  });

  it('is a round fan where it is green: with points it would be the leaf of a plant', async () => {
    const minor = await lib.open(3232771); // Für Elise: broken chords, many leaps, and the colour of A is green
    assert.ok(minor);
    const inC = { ...minor, key: 0, notes: minor.notes.map(([at, long, tone, ...rest]) => [at, long, tone + 3, ...rest]) };
    assert.deepEqual([minor, inC].map((s) => look(s)).map((l) => [l.kind, l.a.q[0] > 0 ? 'points' : 'round']),
      [['frill', 'round'], ['frill', 'points']]);
  });

  it('comes back from the file as it was: hands, voices, drums', async () => {
    const score = {
      bars: 2, beat: 3, bpm: 90, rounds: 2, fifths: -1, key: 5, minor: false,
      lines: [{ name: 'right hand', sound: 'piano' }, { name: 'left hand', sound: 'piano' }, { name: 'drums', sound: '' }],
      line: [2, 1, 0, 0, 1, 0, 2],
      notes: [[0, 50, -1, 80, 0, 3], [0, 300, 41, 60, 0, 2], [0, 100, 65, 73, 1, 0], [100, 200, 69, 73, 1, 0],
        [300, 300, 46, 60, 0, 1], [300, 300, 70, 73, 1, 0], [450, 50, -2, 80, 0, 3]],
    };
    const one = { composers: [['Somebody', 1700, 1750]], meters: ['3/4'], whom: ['piano'], kinds: ['star'], home: Array(12).fill(10),
      ranges: { star: Array(12).fill([1, 1]) }, id: [7], title: ['Untitled'], by: [0], work: [0], meter: [0], bars: [2], bpm: [90],
      for: [0], key: [5], rounds: [2], kind: [0], figure: [''], petals: [5], hue: [30], files: [1], also: [''], liked: [10] };
    const notes = [{ id: 7, user: 3, fifths: -1, lines: score.lines.map((l) => [l.name, l.sound]), more: [], notes: packed(score) }];
    const s = await library(async (name) => (name === 'index.json' ? one : notes)).open(7);
    assert.ok(s);
    assert.deepEqual(s.notes.map((n) => n.slice(0, 6)), score.notes);
    assert.deepEqual([s.line, s.lines, s.beat, s.key, s.minor], [score.line, score.lines, 3, 5, false]);
    assert.equal(s.code, writeCode({ ...score, title: 'Untitled', by: 'Somebody' }).code);
  });

  it('has six others that are like it, never another version of itself', async () => {
    for (const at of places(0, 0.002, 0.02, 0.2, 0.95)) {
      const id = index.id[at], six = await lib.more(id);
      assert.equal(six.length, 6);
      assert.ok(six.every((p) => p.work !== index.work[at]));
      assert.ok(Object.values(Object.groupBy(six, (p) => p.by)).every((x) => (x?.length ?? 0) <= 2), 'two of one composer');
    }
  });
});

describe('eight for a day', () => {
  it('are the same all day, others tomorrow, and by eight composers', async () => {
    const today = await lib.tips(20_000);
    assert.equal(today.length, 8);
    assert.equal(new Set(today.map((p) => p.by)).size, 8);
    assert.deepEqual(await lib.tips(20_000), today);
    const tomorrow = await lib.tips(20_001);
    assert.ok(tomorrow.every((p) => !today.some((q) => q.id === p.id)));
    assert.equal((await lib.tips(-1)).length, 8);
  });

  it('open without the index', async () => {
    const asked: string[] = [], small = library((name) => (asked.push(name), fromDisk(name)));
    for (const piece of await small.tips()) assert.equal((await small.open(piece.id))?.title, piece.title);
    assert.ok(!asked.includes('index.json'));
    assert.equal(new Set(asked).size, asked.length, 'every file once');
  });

  it('try again after a failure', async () => {
    let n = 0;
    const lame = library(async (name) => { if (n++ === 0) throw new Error('no network'); return fromDisk(name); });
    await assert.rejects(lame.tips(), /no network/);
    assert.equal((await lame.tips()).length, 8);
  });

  it('know how many pieces there are', async () => assert.equal(await lib.size(), index.id.length));
});

describe('when the library is built again while the page is open', () => {
  /** The files as they were before: with other pieces in front, so that everything stood in another place. */
  const before = async (name: string) => {
    if (name !== 'index.json') return fromDisk(name);
    const old = structuredClone(index);
    for (const list of Object.values(old)) if (Array.isArray(list) && list.length === index.id.length) list.reverse();
    return old;
  };

  it('a piece still opens with its own notes, and everything is loaded anew only once', async () => {
    const asked: string[] = [];
    let get = before;
    const page = library((name) => (asked.push(name), get(name)));
    const { found: [{ piece }] } = await page.find('mountain king');
    get = fromDisk;
    const s = await page.open(piece.id), real = await lib.open(piece.id);
    assert.deepEqual([s?.title, s?.code], [real?.title, real?.code]);
    assert.equal(asked.filter((name) => name === 'index.json').length, 2);
    assert.deepEqual((await page.more(piece.id)).map((p) => p.id), (await lib.more(piece.id)).map((p) => p.id));
    assert.equal(asked.filter((name) => name === 'index.json').length, 2);
  });

  it('it says so when that does not help, and a lost connection throws nothing away', async () => {
    const id = index.id[0], asked: string[] = [];
    await assert.rejects(library(before).open(id), /not where they should be/);
    let how = async (name: string): Promise<unknown> => { throw new Error(`no network for ${name}`); };
    const page = library((name) => (asked.push(name), name === 'index.json' ? fromDisk(name) : how(name)));
    await assert.rejects(page.open(id), /no network/);
    // the server sends its start page for a file that is gone
    how = async () => JSON.parse('<!doctype html>');
    await assert.rejects(page.open(id), /not where they should be/);
    assert.equal(asked.filter((name) => name === 'index.json').length, 2);
  });
});

describe('the files', () => {
  const names = readdirSync(FILES), bytes = (name: string) => gzipSync(file(name)).length / 1024;
  const notes = names.filter((n) => /^\d+\.json$/.test(n));

  it('are small enough for a phone', () => {
    assert.ok(bytes('index.json') <= 250, `index ${bytes('index.json').toFixed(0)} KB`);
    assert.ok(bytes('tips.json') <= 20, `tips ${bytes('tips.json').toFixed(0)} KB`);
    for (const name of notes) assert.ok(bytes(name) <= 40, `${name} ${bytes(name).toFixed(0)} KB`);
    assert.ok(names.reduce((sum, n) => sum + file(n).length, 0) < 10 * 1024 * 1024);
    assert.equal(notes.length, index.files.length);
  });

  it('hold nothing that was struck out, and nobody who died after 1930', () => {
    const struck = new Set(table('pieces.tsv').filter((r) => r.strike).map((r) => Number(r.id)));
    assert.ok(struck.size > 40);
    assert.deepEqual(index.id.filter((id: number) => struck.has(id)), []);
    const known = new Map(table('composers.tsv').map((r) => [r.name, Number(r.died)]));
    for (const [name, , died] of index.composers) {
      assert.equal(known.get(name), died, name);
      assert.ok(died <= 1930, `${name} died in ${died}`);
    }
  });

  it('ask only for sounds that Strudel has, in pieces that fit the page', () => {
    const sounds = new Set(['piano', '', ...Object.keys(gm)]);
    let at = 0;
    for (const k of index.files.keys()) {
      const list = JSON.parse(file(`${k}.json`));
      assert.equal(list.length, index.files[k]);
      for (const { lines, notes: parts, user } of list) {
        const where = `${index.id[at]} ${index.title[at]}`;
        assert.ok(lines.every(([, sound]: string[]) => sounds.has(sound)), where);
        assert.ok(lines.length <= 6 && lines.length === parts.length && user > 0, where);
        assert.ok(index.bars[at] >= 2 && index.bars[at] <= 16 && index.bpm[at] >= 20 && index.bpm[at] <= 300, where);
        assert.ok(index.title[at].length > 1 && index.title[at].length <= 100 && !/[\u0080-\u009f\ufffd]/.test(index.title[at]), where);
        at++;
      }
    }
    assert.equal(at, index.id.length);
    assert.equal(new Set(index.id).size, at);
  });
});
