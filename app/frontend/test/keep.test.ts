// keep.test.ts — what survives a reload, and what must not: the age rule, the
// deletion when the hour is up, the per-tab job record, and the promise that a
// browser without these stores (or one that refuses them, like Safari in
// private mode) still works.
//
// The song itself lives in IndexedDB, which Node does not have: a small fake
// (fake_idb.ts) stands in for the rules about several tabs, and test/browser
// drives the real one (see its README).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  forgetAll, forgetJob, forgetWhenStale, isFresh, keepTrack, keepUploadId, keptTrack, KEEP_TTL_MS,
  msUntilStale, rememberJob, rememberedJob, rememberedSheet, rememberedSong, rememberSheet, rememberSong,
} from '../src/lib/keep.ts';
import { begin, type } from '../src/lib/versions.ts';
import { fakeIndexedDb, noIndexedDb } from './fake_idb.ts';
import { fakeSession, noSession } from './fake_session.ts';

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

test('the part of the song comes back with the job, unless it is nonsense', () => {
  const { store } = fakeSession();
  rememberJob({ jobId: 'job-7', part: { start: 2, end: 9.5 } });
  assert.deepEqual(rememberedJob()?.part, { start: 2, end: 9.5 });
  for (const part of [null, {}, { start: 'a', end: 3 }, { start: 5, end: 5 }]) {
    store.setItem('restrudel.job', JSON.stringify({ jobId: 'job-7', savedAt: Date.now(), part }));
    assert.equal(rememberedJob()?.jobId, 'job-7');
    assert.equal(rememberedJob()?.part, null);
  }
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

test('the code comes back for the hour of its song; damaged or too old it is thrown away', () => {
  const { store, map } = fakeSession();
  const sheet = { jobId: 'job-7', revision: 2, history: type(begin('one'), 'typed'), wish: null };
  const now = Date.now();
  rememberSheet(sheet, now);
  assert.deepEqual(rememberedSheet(), sheet);
  assert.equal(rememberedSheet(now + KEEP_TTL_MS), null);
  assert.equal(map.size, 0, 'and the stale record is gone');
  rememberSheet(sheet, now - KEEP_TTL_MS);
  assert.equal(map.size, 0, 'too old to be kept at all');
  const kept = { ...sheet, savedAt: now };
  for (const bad of [
    '{not json', '7', '[]', JSON.stringify({ ...kept, jobId: 7 }), JSON.stringify({ ...kept, revision: 'two' }),
    JSON.stringify({ ...kept, history: { versions: [], at: 0, bare: false } }), JSON.stringify({ ...kept, savedAt: null }),
  ]) {
    store.setItem('restrudel.sheet', bad);
    assert.equal(rememberedSheet(), null, bad);
    assert.equal(map.size, 0, bad);
  }
  store.setItem('restrudel.sheet', JSON.stringify({ ...kept, wish: 7 }));
  assert.deepEqual(rememberedSheet(), sheet, 'a wish that is no text is no wish');
});

test('a browser that refuses its stores just behaves as it did before', async () => {
  (globalThis as Record<string, unknown>).sessionStorage = {
    getItem() { throw new Error('private mode'); },
    setItem() { throw new Error('private mode'); },
    removeItem() { throw new Error('private mode'); },
  };
  assert.doesNotThrow(() => rememberJob({ jobId: 'job-7' }));
  assert.equal(rememberedJob(), null);
  assert.doesNotThrow(() => rememberSheet({ jobId: 'job-7', revision: 1, history: begin('one'), wish: null }, Date.now()));
  assert.equal(rememberedSheet(), null);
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

// --- the song on the device --------------------------------------------------
const song = (name: string) => new File([name], `${name}.mp3`, { type: 'audio/mpeg' });

test('without IndexedDB the song is simply not kept — and nothing throws', async () => {
  fakeSession();
  assert.equal((globalThis as Record<string, unknown>).indexedDB, undefined);
  const at = Date.now();
  await assert.doesNotReject(keepTrack(song('one'), at));
  await assert.doesNotReject(keepUploadId(at, 'u2', 12));
  assert.equal(await keptTrack(), null);
  rememberJob({ jobId: 'job-7' });
  await assert.doesNotReject(forgetAll(at));
  assert.equal(rememberedJob(), null, 'forgetAll drops the job even when the song store is missing');
});

test('the song comes back with its bytes, its name and its upload', async (t) => {
  fakeIndexedDb();
  t.after(noIndexedDb);
  const at = Date.now();
  await keepTrack(song('one'), at);
  assert.equal((await keptTrack())?.uploadId, null, 'the reload may come before the upload is through');
  await keepUploadId(at, 'u1', 12);
  const kept = await keptTrack();
  assert.equal(await kept?.file.text(), 'one');
  assert.equal(kept?.file.name, 'one.mp3');
  assert.equal(kept?.uploadId, 'u1');
  assert.equal(kept?.durationSec, 12);
  assert.equal(kept?.savedAt, at);
});

test('a song that is too old does not come back, and is deleted', async (t) => {
  const { data } = fakeIndexedDb();
  t.after(noIndexedDb);
  const at = Date.now() - KEEP_TTL_MS - 1;
  await keepTrack(song('old'), at);
  assert.equal(await keptTrack(), null);
  assert.equal(data.size, 0);
});

test('this tab knows which song is its own', () => {
  const { store } = fakeSession();
  assert.equal(rememberedSong(), null, 'a new tab has none');
  rememberSong(1_700_000_000_000);
  assert.equal(rememberedSong(), 1_700_000_000_000);
  store.setItem('restrudel.song', 'nonsense');
  assert.equal(rememberedSong(), null);
  noSession();
  assert.doesNotThrow(() => rememberSong(1));
  assert.equal(rememberedSong(), null);
});

// Two tabs of one browser share the one place for a song. The second tab picks
// a song of its own while the first is still busy with the old one.
test('the late upload of one tab does not get attached to the song of another', async (t) => {
  fakeIndexedDb();
  t.after(noIndexedDb);
  const first = Date.now() - 2000;
  const second = Date.now() - 1000;
  await keepTrack(song('first'), first);
  await keepTrack(song('second'), second);
  await keepUploadId(first, 'upload of the first', 12);
  const kept = await keptTrack();
  assert.equal(kept?.file.name, 'second.mp3');
  assert.equal(kept?.uploadId, null, 'or a reload would convert the first song under the name of the second');
});

test('"Replace file" and the hour in one tab leave the song of another alone', async (t) => {
  fakeSession();
  fakeIndexedDb();
  t.after(noIndexedDb);
  const first = Date.now() - 2000;
  const second = Date.now() - 1000;
  await keepTrack(song('first'), first);
  rememberSong(first);
  rememberJob({ jobId: 'job-1' });
  await keepTrack(song('second'), second); // the other tab
  await forgetAll(first);
  assert.equal((await keptTrack())?.file.name, 'second.mp3');
  assert.equal(rememberedJob(), null, 'what this tab knew about its own song is gone');
  assert.equal(rememberedSong(), null);
  await forgetAll(second);
  assert.equal(await keptTrack(), null, 'its own song a tab does delete');
  await keepTrack(song('third'), second);
  await forgetAll('any');
  assert.equal(await keptTrack(), null, 'and any song, when none is to be left on this device');
});

test('two tabs at the same moment: neither step is lost between the other tab reading and writing', async (t) => {
  fakeIndexedDb();
  t.after(noIndexedDb);
  const first = Date.now() - 2000;
  const second = Date.now() - 1000;
  await keepTrack(song('first'), first);
  await Promise.all([
    keepUploadId(first, 'upload of the first', 12), // reads the first song …
    keepTrack(song('second'), second), // … and must not write it back over this one
  ]);
  assert.equal((await keptTrack())?.file.name, 'second.mp3');
});
