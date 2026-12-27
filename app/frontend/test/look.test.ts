// look.test.ts — how much the page computes before somebody sees anything. To measure a figure takes some twenty
// milliseconds, and for as long nobody gets an answer from the page.
import assert from 'node:assert/strict';
import { describe, it, type TestContext } from 'node:test';

import { SONGS } from '../src/sketch/examples.js';
import { HAND } from '../src/sketch/hand.js';
import { figureOf, look } from '../src/sketch/look.js';
import { grain, OPEN, SHEET } from '../src/sketch/rose.js';
import { KIND, measure } from '../src/sketch/shapes.js';

/** What it costs: whoever measures a figure asks every point of it for its distance. */
function counter(t: TestContext) {
  const { hypot } = Math;
  let count = 0;
  Math.hypot = (...by) => {
    count++;
    return hypot(...by);
  };
  t.after(() => (Math.hypot = hypot));
  return (work: () => unknown) => {
    count = 0;
    work();
    return count;
  };
}

describe('a figure is measured', () => {
  it('only when somebody wants to see it', (t) => {
    const costs = counter(t);
    let picture = look(SONGS.satie);
    assert.equal(
      costs(() => (picture = look(SONGS.satie))),
      0,
    );
    assert.deepEqual(
      [picture.kind, picture.p, picture.hues.length, picture.lines.length],
      ['skin', 7, 2, 2],
      'its name, its petals and its colours are known without',
    );
    assert.ok(costs(() => assert.deepEqual([picture.a.kind, picture.a.p], [KIND.skin, 7])) > 0);
    assert.ok(costs(() => assert.equal(picture.b.p, 7)) > 0, 'the second part has its own turn');
    assert.equal(
      costs(() => assert.ok(picture.a.ext > 0.7 && picture.b.ext > 0.7 && Math.abs(picture.shift2) < 1.5)),
      0,
      'and nothing is measured twice',
    );
  });

  it('once, when the index of the library has its numbers: for the small one, the large one, and the one that plays', (t) => {
    const costs = counter(t);
    for (const [id, { figure }] of Object.entries(HAND)) {
      const { kind, p, q, e, d } = figure;
      const once = costs(() => measure({ kind: KIND[kind], p, q: [...q], e: [...e], d: [...d] }));
      assert.ok(once > 0);
      assert.equal(
        costs(() => figureOf(figure)),
        once,
        id,
      );
      assert.equal(
        costs(() => assert.equal(look(SONGS[id], figure).a, figureOf(figure))),
        0,
        id,
      );
    }
  });

  it('and its second part when the music comes to it', async (t) => {
    // music.js belongs to a page: it listens whether the phone was locked
    (globalThis as { document?: unknown }).document = new EventTarget();
    const { dance, song } = await import('../src/sketch/music.js');
    const { figure } = HAND.mozart;
    figureOf(figure);
    const costs = counter(t);
    const rings = new Float32Array(1024);
    const seen = { mix: 0, shift: 0 };
    let piece!: ReturnType<typeof song>;
    assert.equal(
      costs(() => (piece = song('mozart', { rounds: 13, figure }))),
      0,
      'the piece is open',
    );
    assert.equal(
      costs(() => dance(piece, 0.5, rings, seen)),
      0,
      'and begins to play',
    );
    assert.deepEqual([seen.mix, seen.shift], [0, -piece.look.a.first]);
    const later = costs(() => {
      for (let at = 1; at < piece.length && !seen.mix; at++) dance(piece, at, rings, seen);
    });
    assert.ok(seen.mix > 0 && later > 0);
  });

  it('never, when it belongs to no song', () => {
    for (const figure of [OPEN, SHEET]) {
      const { kind, p, q, e } = figure;
      const real = measure({ kind, p, q: [...q], e: [...e] });
      for (const name of ['ext', 'grow', 'first'] as const) assert.ok(Math.abs(figure[name] - real[name]) < 1e-9, name);
      assert.deepEqual([figure.d, figure.e], [real.d, real.e]);
    }
  });
});

describe('the second part of a drawing', () => {
  it('begins at a petal of the first, on the shorter way, and a ribbon becomes another ribbon', () => {
    const ribbons = [];
    for (const [id, score] of Object.entries(SONGS)) {
      const { a, b, p, kind, second, shift2 } = look(score);
      const petals = (shift2 + b.first) * p;
      assert.ok(Math.abs(petals - Math.round(petals)) < 1e-9, id);
      assert.ok(Math.abs(shift2 + a.first) * p < 0.5 + 1e-9, id);
      assert.deepEqual([a.name, b.name], [kind, second], id);
      assert.notDeepEqual([a.kind, a.q, a.e], [b.kind, b.q, b.e], id);
      assert.equal(
        measure({ ...b, q: [...b.q], e: [...b.e], d: [...b.d] }).ext,
        b.ext,
        `${id} is measured as it is drawn`,
      );
      if (kind !== 'knot') continue;
      ribbons.push(id);
      assert.equal(second, 'knot');
      assert.ok(Math.abs(b.q[0] - a.q[0]) > 0.2 * a.q[0]);
    }
    assert.ok(ribbons.length > 0);
  });
});

describe('the paper', () => {
  it('has a grain without seams: a tile goes on at its own other edge', () => {
    const size = 256;
    const made = grain(size);
    let tile = made.next();
    while (!tile.done) tile = made.next();
    const { data } = tile.value;
    // 0: the teeth, 1: the clouds
    for (const kind of [0, 1]) {
      const at = (x: number, y: number) => data[4 * ((y % size) * size + (x % size)) + kind];
      const mean = (of: (i: number) => number) =>
        Array.from({ length: size }, (_, i) => of(i)).reduce((a, b) => a + b) / size;
      const grey = mean((y) => mean((x) => at(x, y)));
      const spread = Math.sqrt(mean((y) => mean((x) => (at(x, y) - grey) ** 2)));
      assert.ok(Math.abs(grey - 127) < 1 && Math.abs(spread - 53) < 1.5, `${grey}, ${spread}`);
      const steps = [
        (at_: number, along: number) => Math.abs(at(at_, along) - at(at_ + 1, along)),
        (at_: number, along: number) => Math.abs(at(along, at_) - at(along, at_ + 1)),
      ];
      for (const step of steps) {
        const inside = mean((k) => mean((i) => step(k, i)));
        const seam = mean((i) => step(size - 1, i));
        assert.ok(seam < 1.5 * inside, `${seam} at the edge, ${inside} everywhere`);
      }
      // how much one column differs from the next, and one row
      const spreadOf = (of: (i: number) => number) => {
        const usual = mean(of);
        return Math.sqrt(mean((i) => (of(i) - usual) ** 2));
      };
      const columns = spreadOf((x) => mean((y) => at(x, y)));
      const rows = spreadOf((y) => mean((x) => at(x, y)));
      assert.ok(columns < 1.5 * rows && rows < 1.5 * columns, `stripes: ${columns} and ${rows}`);
    }
  });
});
