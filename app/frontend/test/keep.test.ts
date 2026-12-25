// keep.test.ts — what survives a reload, and what must not: the age rule, the
// per-tab job record, and the promise that a browser without these stores (or
// one that refuses them, like Safari in private mode) still works.
//
// The song itself lives in IndexedDB, which Node does not have: that half is
// proven in a real browser, see /home/henrik/.cache/restrudel-step2.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  forgetAll, forgetJob, isFresh, keepTrack, keepUploadId, keptTrack, KEEP_TTL_MS, rememberJob, rememberedJob,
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
  store.setItem('restrudel.job', JSON.stringify({ jobId: 'old', uploadId: null, savedAt: 1000 }));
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
