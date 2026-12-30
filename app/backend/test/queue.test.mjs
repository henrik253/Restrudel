// queue.test.mjs — who may go to the model, and what the others read (src/queue.mjs).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Queue } from '../src/queue.mjs';

/** A line to look at: who is in, in the order in which they went, and what the others were told last. */
function lineOf(width) {
  const queue = new Queue(width);
  const went = [];
  const told = {};
  const leave = {};
  const stop = {};
  const come = (name, visitor = name, signal = (stop[name] = new AbortController()).signal) => {
    return queue.enter(visitor, { signal, onMove: (before) => { told[name] = before; } }).then(
      (out) => { went.push(name); delete told[name]; leave[name] = out; },
      () => { delete told[name]; },
    );
  };
  const settled = () => new Promise((r) => { setImmediate(r); });
  return {
    come,
    went,
    told,
    settled,
    async leave(name) {
      leave[name]();
      await settled();
    },
    async stop(name) {
      stop[name].abort();
      await settled();
    },
  };
}

describe('the line in front of the model', () => {
  it('has so many places, and the first one goes in first', async () => {
    const line = lineOf(2);
    for (const name of ['a', 'b', 'c', 'd']) line.come(name);
    await line.settled();
    assert.deepEqual(line.went, ['a', 'b']);
    await line.leave('b');
    await line.leave('a');
    assert.deepEqual(line.went, ['a', 'b', 'c', 'd']);
  });

  it('says how many are before you, and again whenever that changes', async () => {
    const line = lineOf(1);
    for (const name of ['a', 'b', 'c', 'd']) line.come(name);
    await line.settled();
    assert.deepEqual(line.told, { b: 0, c: 1, d: 2 });
    await line.leave('a');
    assert.deepEqual(line.told, { c: 0, d: 1 });
    await line.stop('c');
    assert.deepEqual(line.told, { d: 0 });
  });

  it('says nothing to somebody who finds a place at once', async () => {
    const heard = [];
    await new Queue(1).enter('a', { signal: new AbortController().signal, onMove: (before) => heard.push(before) });
    assert.deepEqual(heard, []);
  });

  it('lets others go before the second snippet of one visitor, who does not fill all places', async () => {
    const line = lineOf(2);
    line.come('a1', 'a');
    line.come('a2', 'a');
    line.come('a3', 'a');
    line.come('b1', 'b');
    await line.settled();
    assert.deepEqual(line.went, ['a1', 'a2'], 'nobody else was there');
    assert.deepEqual(line.told, { b1: 0, a3: 1 }, 'the number of a3 has grown, because that is how it is now');
    await line.leave('a1');
    assert.deepEqual(line.went, ['a1', 'a2', 'b1']);
  });

  it('and yet nobody waits for ever: when none of theirs is ahead any more, no newcomer gets before them', async () => {
    const line = lineOf(1);
    line.come('a1', 'a');
    line.come('a2', 'a');
    line.come('b1', 'b');
    await line.settled();
    assert.deepEqual(line.told, { b1: 0, a2: 1 });
    await line.leave('a1');
    assert.deepEqual(line.went, ['a1', 'b1'], 'what was said is what happens');
    line.come('c1', 'c');
    await line.settled();
    assert.deepEqual(line.told, { a2: 0, c1: 1 });
  });

  it('two visitors with many snippets take turns', async () => {
    const line = lineOf(1);
    for (const name of ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']) line.come(name, name[0]);
    await line.settled();
    assert.deepEqual(line.told, { b1: 0, a2: 1, b2: 2, a3: 3, b3: 4 });
  });

  it('knows nobody after a restart, so everybody is somebody else', async () => {
    const line = lineOf(1);
    line.come('x', null);
    line.come('y', null);
    line.come('z');
    await line.settled();
    assert.deepEqual(line.told, { y: 0, z: 1 });
  });

  it('a place can be given back only once', async () => {
    const line = lineOf(1);
    for (const name of ['a', 'b', 'c']) line.come(name);
    await line.settled();
    await line.leave('a');
    await line.leave('a');
    assert.deepEqual(line.went, ['a', 'b']);
  });

  it('who has stopped does not get in', async () => {
    const line = lineOf(1);
    line.come('a');
    line.come('b');
    line.come('c');
    await line.settled();
    await line.stop('b');
    await line.leave('a');
    assert.deepEqual(line.went, ['a', 'c']);
  });

  it('and neither does who had stopped before', async () => {
    const line = lineOf(1);
    const came = line.come('a', 'a', AbortSignal.abort());
    line.come('b');
    await came;
    assert.deepEqual(line.went, ['b']);
  });
});
