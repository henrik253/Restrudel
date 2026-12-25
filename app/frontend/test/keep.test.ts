// keep.test.ts — what survives a reload, and what must not: the age rule, the
// deletion when the hour is up, the per-tab job record, and the promise that a
// browser without these stores (or one that refuses them, like Safari in
// private mode) still works.
//
// The song itself lives in IndexedDB, which Node does not have: that half is
// driven in a real browser by test/browser (see its README).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  forgetAll, forgetJob, forgetWhenStale, isFresh, keepTrack, keepUploadId, keptTrack, KEEP_TTL_MS,
  msUntilStale, rememberJob, rememberedJob,
} from '../src/lib/keep.ts';

function fakeSession() {
  const map = new Map<string, string>();
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  (globalThis as Record<string, unknown>).sessionStorage = store;
  return { store, map };
}

function noSession() {
  delete (globalThis as Record<string, unknown>).sessionStorage;
}

test('fresh means younger than the hour the server keeps an upload', () => {
  const now = 1_700_000_000_000;
  assert.equal(KEEP_TTL_MS, 60 * 60 * 1000);
  assert.equal(isFresh(now, now), true);
  assert.equal(isFresh(now - KEEP_TTL_MS + 1000, now), true);
  assert.equal(isFresh(now - KEEP_TTL_MS, now), false, 'exactly the TTL is already too old');
  assert.equal(isFresh(now - 2 * KEEP_TTL_MS, now), false);
  assert.equal(isFresh(now + 60_000, now), false, 'a clock that jumped backwards must not resurrect a job');
  assert.equal(isFresh(undefined, now), false);
  assert.equal(isFresh('yesterday', now), false);
  assert.equal(isFresh(Number.NaN, now), false);
});

test('the job id comes back, once, for this tab', () => {
  const { map } = fakeSession();
  rememberJob({ jobId: 'job-7' });
  assert.equal(map.size, 1);
  assert.equal(rememberedJob()?.jobId, 'job-7');
  forgetJob();
  assert.equal(rememberedJob(), null);
  assert.equal(map.size, 0);
});

test('a job older than the TTL is forgotten instead of subscribed to', () => {
  const { store } = fakeSession();
  store.setItem('restrudel.job', JSON.stringify({ jobId: 'old', savedAt: 1000 }));
  assert.equal(rememberedJob(1000 + KEEP_TTL_MS + 1), null);
  assert.equal(store.getItem('restrudel.job'), null, 'and the stale record is gone');
});

test('a damaged record is thrown away, not thrown at the visitor', () => {
  const { store } = fakeSession();
  store.setItem('restrudel.job', '{not json');
  assert.equal(rememberedJob(), null);
  store.setItem('restrudel.job', JSON.stringify({ savedAt: Date.now() })); // no job id
  assert.equal(rememberedJob(), null);
});

test('a browser that refuses its stores just behaves as it did before', async () => {
  (globalThis as Record<string, unknown>).sessionStorage = {
    getItem() { throw new Error('private mode'); },
    setItem() { throw new Error('private mode'); },
    removeItem() { throw new Error('private mode'); },
  };
  assert.doesNotThrow(() => rememberJob({ jobId: 'job-7' }));
  assert.equal(rememberedJob(), null);
  assert.doesNotThrow(() => forgetJob());
  noSession();
  assert.doesNotThrow(() => rememberJob({ jobId: 'job-7' }));
  assert.equal(rememberedJob(), null);
});

// --- the hour the page promises -------------------------------------------
// A clock the test owns: `sleep` moves time on WITHOUT running timers, which is
// what a suspended tab (a locked phone) does to them.
function fakeClock(start = 1_700_000_000_000) {
  let now = start;
  const timers = [];
  return {
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { fn, at: now + ms, dead: false };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => { if (t) t.dead = true; },
    sleep: (ms) => { now += ms; },
    tick(ms) {
      now += ms;
      for (;;) {
        const due = timers.filter((t) => !t.dead && t.at <= now).sort((a, b) => a.at - b.at)[0];
        if (!due) return;
        due.dead = true;
        due.fn();
      }
    },
    armed: () => timers.filter((t) => !t.dead).length,
  };
}

function fakeDoc() {
  const handlers = new Map();
  return {
    visibilityState: 'visible',
    addEventListener: (type, fn) => handlers.set(type, fn),
    removeEventListener: (type) => handlers.delete(type),
    fire(type) { handlers.get(type)?.(); },
    listens: (type) => handlers.has(type),
  };
}

test('milliseconds left before a kept song is too old', () => {
  const now = 1_700_000_000_000;
  assert.equal(msUntilStale(now, now), KEEP_TTL_MS);
  assert.equal(msUntilStale(now - 1000, now), KEEP_TTL_MS - 1000);
  assert.equal(msUntilStale(now - KEEP_TTL_MS, now), 0, 'already too old');
  assert.equal(msUntilStale(undefined, now), 0, 'nonsense means delete it now');
});

test('the song is deleted when the hour is up, not only at the next visit', () => {
  const clock = fakeClock();
  const doc = fakeDoc();
  let forgotten = 0;
  const timer = forgetWhenStale(clock.now(), { ...clock, doc, forget: () => { forgotten += 1; } });
  clock.tick(KEEP_TTL_MS - 1000);
  assert.equal(forgotten, 0, 'still inside the hour');
  clock.tick(1000);
  assert.equal(forgotten, 1, 'the hour is up: the song leaves this device by itself');
  assert.equal(clock.armed(), 0, 'and no timer is left running');
  timer.stop();
  assert.equal(doc.listens('visibilitychange'), false, 'the listener is cleaned up');
});

test('a phone that slept through the hour deletes the song when it comes back', () => {
  const clock = fakeClock();
  const doc = fakeDoc();
  let forgotten = 0;
  forgetWhenStale(clock.now(), { ...clock, doc, forget: () => { forgotten += 1; } });
  // Locked phone: the tab is frozen, its timers do not run, the hour passes.
  doc.visibilityState = 'hidden';
  clock.sleep(2 * KEEP_TTL_MS);
  assert.equal(forgotten, 0);
  doc.visibilityState = 'visible';
  doc.fire('visibilitychange');
  assert.equal(forgotten, 1, 'unlocked after the hour: the song is gone, not resurrected');
});

test('a song that is already too old is deleted at once', () => {
  const clock = fakeClock();
  let forgotten = 0;
  forgetWhenStale(clock.now() - KEEP_TTL_MS - 1, { ...clock, doc: fakeDoc(), forget: () => { forgotten += 1; } });
  assert.equal(forgotten, 1);
});

test('"Replace file" stops the timer: nothing is deleted twice', () => {
  const clock = fakeClock();
  let forgotten = 0;
  const timer = forgetWhenStale(clock.now(), { ...clock, doc: fakeDoc(), forget: () => { forgotten += 1; } });
  timer.stop(); // the song has already left by another route
  clock.tick(2 * KEEP_TTL_MS);
  assert.equal(forgotten, 0);
  assert.equal(clock.armed(), 0);
});

test('without IndexedDB the song is simply not kept — and nothing throws', async () => {
  fakeSession();
  assert.equal((globalThis as Record<string, unknown>).indexedDB, undefined);
  const file = new File([new Uint8Array([1, 2, 3])], 'song.mp3', { type: 'audio/mpeg' });
  await assert.doesNotReject(keepTrack(file, { uploadId: 'u1', durationSec: 12 }));
  await assert.doesNotReject(keepUploadId('u2', 12));
  assert.equal(await keptTrack(), null);
  rememberJob({ jobId: 'job-7' });
  await assert.doesNotReject(forgetAll());
  assert.equal(rememberedJob(), null, 'forgetAll drops the job even when the song store is missing');
});
