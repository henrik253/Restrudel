// keep.ts — the little that has to survive a reload or a locked phone: which
// job is running, the song it belongs to, and the code on the sheet with
// everything the visitor has typed into it.
//
// Two stores, on purpose:
//   * sessionStorage holds the job id, which song it belongs to, and the code.
//     It is per tab, so a second tab never steals the first tab's job, and it
//     is gone with the tab.
//   * IndexedDB holds the picked file itself — a song is megabytes, and
//     sessionStorage takes strings only. There is one place for it, shared by
//     all tabs of this browser. So a song is known by the moment it was picked
//     (`savedAt`), and a tab only ever changes or deletes its own: the late
//     upload or the timer of one tab must not touch what another tab has put
//     there since.
//
// Everything here is best-effort: Safari in private mode throws on both stores,
// and a browser without them behaves exactly as the app did before this file.
// Nothing is ever sent anywhere; this is the visitor's own device.
//
// Everything is dropped by forgetAll() ("Replace file", or the visitor wants no
// song left on this device) and by age — KEEP_TTL_MS matches the hour the
// server keeps an upload, so a restored song can still be cut server-side. The
// code goes with its song, by the same clock. "By age" means all three of
// these, which is what the footer line on the page promises:
//   * forgetWhenStale() deletes them the moment the hour is up while the page
//     is open (and re-checks when the phone comes back, because a suspended tab
//     does not run its timers);
//   * a stale record is deleted when it is read, so the next visit clears it;
//   * nothing is ever sent anywhere, so "deleted" means gone from this device.
// A tab that is closed before the hour is up keeps the bytes until the next
// visit: pagehide cannot tell a reload from a close, and deleting there would
// break the one feature this file exists for.
import { isHistory, onlyShown, type History } from './versions.ts';

/** How long a kept song and job stay usable. The server's upload TTL. */
export const KEEP_TTL_MS = 60 * 60 * 1000;

/** From where to where in the song, in seconds. */
export interface Part {
  start: number;
  end: number;
}

export interface KeptJob {
  jobId: string;
  savedAt: number;
  /** The part of the song this job is about, so that it can be played again. */
  part: Part | null;
}

/** The code on the sheet. */
export interface Sheet {
  /** The conversion it came from, and the newest of its results that is in here. */
  jobId: string;
  revision: number;
  history: History;
  /** The change in words that the server is working on, or could not make. */
  wish: string | null;
}

export interface KeptTrack {
  file: File;
  uploadId: string | null;
  durationSec: number | null;
  /** The moment it was picked: the age, and the name of the song in the store. */
  savedAt: number;
}

/** The record in IndexedDB. */
interface Kept {
  blob: Blob;
  name?: string;
  type?: string;
  uploadId?: string | null;
  durationSec?: number | null;
  savedAt?: number;
}

const JOB_KEY = 'restrudel.job';
const SONG_KEY = 'restrudel.song';
const SHEET_KEY = 'restrudel.sheet';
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
    forget = () => forgetAll(savedAt),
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
export function rememberJob(job: { jobId: string; part?: Part | null }): void {
  const store = session();
  if (!store || !job.jobId) return;
  try {
    store.setItem(JOB_KEY, JSON.stringify({ jobId: job.jobId, savedAt: Date.now(), part: job.part ?? null }));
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
    const { start, end } = kept.part ?? {};
    const part = Number.isFinite(start) && Number.isFinite(end) && end! > start! ? { start: start!, end: end! } : null;
    return { jobId: kept.jobId, savedAt: kept.savedAt as number, part };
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

/**
 * Keep the code on the sheet, for as long as the song it belongs to
 * (`savedAt`). Called with every letter somebody types: a reload does not ask.
 */
export function rememberSheet(sheet: Sheet, savedAt: number): void {
  const store = session();
  if (!store || !isFresh(savedAt)) return;
  const put = (kept: Sheet) => store.setItem(SHEET_KEY, JSON.stringify({ ...kept, savedAt }));
  try {
    put(sheet);
  } catch {
    try {
      // No room for the way back. What lies on the sheet is worth more.
      put({ ...sheet, history: onlyShown(sheet.history) });
    } catch {
      // blocked, or no room at all: then a reload finds what there was room for before
    }
  }
}

/** The code this tab had on its sheet, or null when there is none or it is too old. */
export function rememberedSheet(now = Date.now()): Sheet | null {
  try {
    const kept = JSON.parse(session()?.getItem(SHEET_KEY) ?? 'null') as (Partial<Sheet> & { savedAt?: number }) | null;
    if (!kept) return null;
    const { jobId, revision, history, wish, savedAt } = kept;
    if (isFresh(savedAt, now) && typeof jobId === 'string' && Number.isInteger(revision) && isHistory(history)) {
      return { jobId, revision: revision!, history, wish: typeof wish === 'string' ? wish : null };
    }
  } catch {
    // blocked, or damaged
  }
  forgetSheet();
  return null;
}

export function forgetSheet(): void {
  try {
    session()?.removeItem(SHEET_KEY);
  } catch {
    // same as forgetJob
  }
}

/** Note which song this tab is working on. */
export function rememberSong(savedAt: number): void {
  try {
    session()?.setItem(SONG_KEY, String(savedAt));
  } catch {
    // blocked: a reload then takes the kept song as it finds it
  }
}

/** The song this tab was working on (its `savedAt`), or null for a new tab. */
export function rememberedSong(): number | null {
  try {
    const at = Number(session()?.getItem(SONG_KEY) ?? Number.NaN);
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

function forgetSong(): void {
  try {
    session()?.removeItem(SONG_KEY);
  } catch {
    // same as forgetJob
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
 * One step on the kept song: look at it, then write, delete or leave it. All in
 * one transaction, so nothing another tab does can come in between.
 */
async function change(decide: (kept: Kept | null) => Kept | 'delete' | 'leave'): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const step = db.transaction(STORE, 'readwrite');
      step.oncomplete = () => resolve();
      step.onabort = () => resolve(); // no room left, for instance: then it is not kept
      const store = step.objectStore(STORE);
      const read = store.get(SLOT);
      read.onsuccess = () => {
        const next = decide((read.result ?? null) as Kept | null);
        if (next === 'delete') store.delete(SLOT);
        else if (next !== 'leave') store.put(next, SLOT);
      };
    } catch {
      resolve();
    }
  });
  db.close();
}

/**
 * Keep the picked song on this device, so a reload can put the waveform back
 * and an expired upload can be sent again without asking for the file.
 * `uploadId`: the server has the song already (an example).
 */
export function keepTrack(file: File, savedAt: number, uploadId: string | null = null): Promise<void> {
  return change(() => ({
    blob: file, name: file.name, type: file.type, uploadId, durationSec: null, savedAt,
  }));
}

/** Note the upload this song now has — unless another song is there by now. */
export function keepUploadId(savedAt: number, uploadId: string, durationSec: number | null = null): Promise<void> {
  return change((kept) => (kept?.savedAt === savedAt
    ? { ...kept, uploadId, durationSec: durationSec ?? kept.durationSec ?? null }
    : 'leave'));
}

/** The song this browser kept, or null when there is none or it is too old. */
export async function keptTrack(now = Date.now()): Promise<KeptTrack | null> {
  const db = await openDb();
  if (!db) return null;
  const kept = await tx<Kept>(db, 'readonly', (store) => store.get(SLOT));
  db.close();
  if (!kept?.blob) return null;
  if (!isFresh(kept.savedAt, now)) {
    await change((k) => (isFresh(k?.savedAt, now) ? 'leave' : 'delete'));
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

/**
 * "Replace file", or the hour is up: the song of this tab, its job and its code
 * leave this device together. A song another tab has put there since stays,
 * except with 'any': then no song is left here.
 */
export async function forgetAll(which: number | 'any'): Promise<void> {
  forgetJob();
  forgetSheet();
  forgetSong();
  await change((kept) => (which === 'any' || kept?.savedAt === which ? 'delete' : 'leave'));
}
