// keep.ts — the little that has to survive a reload or a locked phone: which
// job is running and the song it belongs to.
//
// Two stores, on purpose:
//   * sessionStorage holds the job id and the upload id. It is per tab, so a
//     second tab never steals the first tab's job, and it is gone with the tab.
//   * IndexedDB holds the picked file itself — a song is megabytes, and
//     sessionStorage takes strings only.
//
// Everything here is best-effort: Safari in private mode throws on both stores,
// and a browser without them behaves exactly as the app did before this file.
// Nothing is ever sent anywhere; this is the visitor's own device.
//
// Both are dropped by forgetAll() ("Replace file") and by age — KEEP_TTL_MS
// matches the hour the server keeps an upload, so a restored song can still be
// cut server-side. "By age" means all three of these, which is what the footer
// line on the page promises:
//   * forgetWhenStale() deletes them the moment the hour is up while the page
//     is open (and re-checks when the phone comes back, because a suspended tab
//     does not run its timers);
//   * a stale record is deleted when it is read, so the next visit clears it;
//   * nothing is ever sent anywhere, so "deleted" means gone from this device.
// A tab that is closed before the hour is up keeps the bytes until the next
// visit: pagehide cannot tell a reload from a close, and deleting there would
// break the one feature this file exists for.

/** How long a kept song and job stay usable. The server's upload TTL. */
export const KEEP_TTL_MS = 60 * 60 * 1000;

export interface KeptJob {
  jobId: string;
  savedAt: number;
}

export interface KeptTrack {
  file: File;
  uploadId: string | null;
  durationSec: number | null;
  savedAt: number;
}

const JOB_KEY = 'restrudel.job';
const DB_NAME = 'restrudel';
const DB_VERSION = 1;
const STORE = 'track';
const SLOT = 'current';

/**
 * Is a kept thing still worth restoring? Pure on purpose: this is the rule the
 * tests pin down, and a clock skew (savedAt in the future) counts as stale.
 */
export function isFresh(savedAt: unknown, now = Date.now(), ttlMs = KEEP_TTL_MS): boolean {
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return false;
  return savedAt <= now && now - savedAt < ttlMs;
}

/**
 * How long until this kept thing is too old — 0 when it already is (or when
 * savedAt is nonsense, which also means "delete it now").
 */
export function msUntilStale(savedAt: unknown, now = Date.now(), ttlMs = KEEP_TTL_MS): number {
  if (!isFresh(savedAt, now, ttlMs)) return 0;
  return (savedAt as number) + ttlMs - now;
}

export interface ForgetTimer {
  /** Stop waiting (the song left for another reason). */
  stop: () => void;
}

interface TimerDeps {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  forget?: () => unknown;
  /** Where "is the page back?" is listened for; omitted in tests. */
  doc?: { addEventListener: Document['addEventListener']; removeEventListener: Document['removeEventListener']; visibilityState: string } | null;
}

/**
 * Keep the promise on the page: delete the song and the job the moment the hour
 * is up. A timer alone is not enough — a locked phone suspends timers, so the
 * age is checked again whenever the page becomes visible, and a timer that
 * fires late deletes immediately. `forget` is called at most once.
 */
export function forgetWhenStale(savedAt: number, deps: TimerDeps = {}): ForgetTimer {
  const {
    now = Date.now,
    setTimer = (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimer = (h: unknown) => clearTimeout(h as number),
    forget = forgetAll,
    doc = typeof document === 'undefined' ? null : document,
  } = deps;

  let handle: unknown = null;
  let done = false;

  const stop = () => {
    if (handle !== null) clearTimer(handle);
    handle = null;
    doc?.removeEventListener('visibilitychange', onVisible);
  };

  function fire() {
    if (done) return;
    done = true;
    stop();
    void forget();
  }

  function arm() {
    if (done) return;
    if (handle !== null) clearTimer(handle);
    const left = msUntilStale(savedAt, now());
    if (left <= 0) {
      fire();
      return;
    }
    handle = setTimer(arm, left);
  }

  function onVisible() {
    if (doc?.visibilityState === 'visible') arm();
  }

  doc?.addEventListener('visibilitychange', onVisible);
  arm();
  return { stop: () => { done = true; stop(); } };
}

/** sessionStorage, or null where it is blocked (private mode throws on access). */
function session(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Remember the running job. Called the moment the server accepts it. */
export function rememberJob(job: { jobId: string }): void {
  const store = session();
  if (!store || !job.jobId) return;
  try {
    store.setItem(JOB_KEY, JSON.stringify({ jobId: job.jobId, savedAt: Date.now() }));
  } catch {
    // storage full or blocked — the job simply will not survive a reload
  }
}

/** The job this tab was running, if it is still young enough to subscribe to. */
export function rememberedJob(now = Date.now()): KeptJob | null {
  const store = session();
  if (!store) return null;
  let raw: string | null = null;
  try {
    raw = store.getItem(JOB_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const kept = JSON.parse(raw) as Partial<KeptJob>;
    if (typeof kept?.jobId !== 'string' || !kept.jobId) return null;
    if (!isFresh(kept.savedAt, now)) {
      forgetJob();
      return null;
    }
    return { jobId: kept.jobId, savedAt: kept.savedAt as number };
  } catch {
    forgetJob();
    return null;
  }
}

export function forgetJob(): void {
  try {
    session()?.removeItem(JOB_KEY);
  } catch {
    // nothing to do: there is no job to forget if we cannot even reach the store
  }
}

/** IndexedDB, or null where it is missing or blocked. */
function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      if (!globalThis.indexedDB) return resolve(null);
      req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    // A reload while the tab still holds a connection can block the open.
    req.onblocked = () => resolve(null);
  });
}

function tx<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T | null> {
  return new Promise((resolve) => {
    let req: IDBRequest;
    try {
      req = run(db.transaction(STORE, mode).objectStore(STORE));
    } catch {
      return resolve(null);
    }
    req.onsuccess = () => resolve((req.result ?? null) as T | null);
    req.onerror = () => resolve(null);
  });
}

/**
 * Keep the picked song on this device, so a reload can put the waveform back
 * and an expired upload can be sent again without asking for the file.
 */
export async function keepTrack(
  file: File,
  { uploadId = null, durationSec = null }: { uploadId?: string | null; durationSec?: number | null } = {},
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await tx(db, 'readwrite', (store) =>
    store.put(
      { blob: file, name: file.name, type: file.type, uploadId, durationSec, savedAt: Date.now() },
      SLOT,
    ),
  );
  db.close();
}

/** Note the upload this song now has, without writing the bytes again. */
export async function keepUploadId(uploadId: string | null, durationSec: number | null = null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const kept = await tx<Record<string, unknown>>(db, 'readonly', (store) => store.get(SLOT));
  if (kept) {
    await tx(db, 'readwrite', (store) =>
      store.put({ ...kept, uploadId, durationSec: durationSec ?? kept.durationSec ?? null }, SLOT),
    );
  }
  db.close();
}

/** The song this browser kept, or null when there is none or it is too old. */
export async function keptTrack(now = Date.now()): Promise<KeptTrack | null> {
  const db = await openDb();
  if (!db) return null;
  const kept = await tx<{
    blob: Blob; name?: string; type?: string; uploadId?: string | null; durationSec?: number | null; savedAt?: number;
  }>(db, 'readonly', (store) => store.get(SLOT));
  db.close();
  if (!kept?.blob) return null;
  if (!isFresh(kept.savedAt, now)) {
    await forgetTrack();
    return null;
  }
  const name = kept.name ?? 'song.mp3';
  const type = kept.type || 'audio/mpeg';
  // Reconstruct a File: a stored File survives structured cloning in Chrome and
  // Safari, but a plain Blob is what we can count on everywhere.
  const file = kept.blob instanceof File ? kept.blob : new File([kept.blob], name, { type });
  return {
    file,
    uploadId: kept.uploadId ?? null,
    durationSec: kept.durationSec ?? null,
    savedAt: kept.savedAt as number,
  };
}

export async function forgetTrack(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await tx(db, 'readwrite', (store) => store.delete(SLOT));
  db.close();
}

/** "Replace file": the old song and its job leave this device together. */
export async function forgetAll(): Promise<void> {
  forgetJob();
  await forgetTrack();
}
