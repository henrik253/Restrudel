// store.test.mjs — what is written to the disk, what never is, and that no
// conversion fails because of the disk. The restarts themselves, with processes
// that are really killed, are in restart.test.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { loadConfig } from '../src/config.mjs';
import { createApp } from '../src/server.mjs';
import { NO_STORE, openStore, readSteps } from '../src/store.mjs';
import {
  closeAfterEach, encodeJobCreate, fakeM2S, makeTestWav, noSqlite, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const sqlite = process.getBuiltinModule?.('node:sqlite');
const HOUR = 60 * 60 * 1000;
const closing = closeAfterEach();

/** An app with its store in `dataDir` that converts in no time: nothing in it is real but the store. */
const appIn = (dataDir, overrides = {}) => closing(createApp(testConfig({
  dataDir,
  uploads: { dir: undefined }, // the one in `dataDir`
  transcriber: 'mock',
  defaultCodegen: 'm2s',
  ...fakeM2S(),
  dataGenDir: '/nonexistent', // no engine to check the code with
  logLevel: 'error',
  ...overrides,
})));

/** Now it has its port, and goes on with what is on the disk. */
async function started(app) {
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  return app;
}
const startApp = (...args) => started(appIn(...args));

/** What a visitor sends, with everything in it that must not stay. */
const request = (extra = {}) => ({
  wavBuffer: makeTestWav(4),
  prompt: 'a grittier bass please',
  snippet: { selStartSec: 0, selEndSec: 4, sourceName: 'My unreleased song.mp3' },
  visitor: '203.0.113.9',
  ...extra,
});
/** Traces of it: guidance, song name, code, notes. */
const TRACES = ['a grittier bass please', 'My unreleased song.mp3', 'bd sd hh hh', '"pitch":'];

const ended = (job) => until('the job to end', () => job.finishedAt !== null);

/** The files below `dir` with this text somewhere in their bytes. */
const filesWith = (dir, text) => readdirSync(dir, { recursive: true })
  .map((name) => join(dir, name))
  .filter((path) => statSync(path).isFile() && readFileSync(path).includes(text));

/** A song that was uploaded `age` ms ago, in the folder and on the list. */
function song(store, { age = 0, bytes = 128_044 } = {}) {
  const id = randomUUID();
  const file = `${id}.wav`;
  writeFileSync(join(store.uploadDir, file), makeTestWav(4));
  const probe = { durationSec: 4, codec: 'pcm_s16le', channels: 1, sampleRate: 16000, format: 'wav' };
  store.saveUpload({ id, file, filename: 'My song.wav', bytes, probe, lastUsedAt: Date.now() - age });
  return id;
}

/** A data folder as a killed server leaves it: these conversions are in it, and none of them is finished. */
async function leftBehind(...jobs) {
  const dir = tempDir();
  const store = openStore({ dataDir: dir }, notebook());
  const job = (await startApp(null)).jobManager.createJob(request()); // only its fields are of interest
  for (const fields of jobs) store.saveJob({ ...job, finishedAt: null, ...fields }, { clip: makeTestWav(4) });
  store.close();
  return dir;
}

/** A log that can be read. */
function notebook() {
  const lines = [];
  return { lines, error: (m) => lines.push(`error ${m}`), info: (m) => lines.push(`info ${m}`) };
}

describe('a conversion on the disk', { skip: noSqlite }, () => {
  it('comes back as it was; a new field is kept, or left out on purpose', async () => {
    const dir = tempDir();
    let app = await startApp(dir);
    const job = app.jobManager.createJob(request({ bpmHint: 98, model: 'base', peakDb: -6 }));
    await ended(job);
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    await app.close();

    app = await startApp(dir);
    const { visitor, abort, ...back } = app.jobManager.get(job.id);
    assert.equal(visitor, null, 'after a restart a job belongs to nobody');
    const { visitor: _, abort: __, ...before } = job;
    assert.deepEqual(back, JSON.parse(JSON.stringify(before)));
  });

  it('goes on after those the GPU has already: it does not keep their results for ever', async () => {
    const app = appIn(await leftBehind(
      { id: 'waits', status: 'queued', startedAt: Date.now() - 2000 },
      { id: 'at the GPU', status: 'transcribing', startedAt: Date.now() - 1000, gpuJob: 'gpu-1' },
    ));
    const asked = [];
    app.jobManager.transcriber = { transcribe: async (wav, { gpuJob }) => { asked.push(gpuJob); return { events: [] }; } };
    await started(app);
    await until('both to be asked for', () => asked.length === 2);
    assert.deepEqual(asked, ['gpu-1', null]);
  });

  it('does not go on when it began more than an hour ago: nobody waits for it any more', async () => {
    const dir = await leftBehind({ id: 'too old', status: 'transcribing', startedAt: Date.now() - HOUR - 1, gpuJob: 'gpu-1' });
    const app = appIn(dir);
    app.jobManager.transcriber = { transcribe: async () => { throw new Error('the GPU was asked for it'); } };
    await started(app);
    assert.equal(app.jobManager.get('too old'), undefined);
    for (const trace of TRACES) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
  });

  it('is gone after its hour, from every file; the visitor\'s address was never there', async () => {
    const dir = tempDir();
    const app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    for (const trace of TRACES) assert.notDeepEqual(filesWith(dir, trace), [], `"${trace}" has to be there first`);
    assert.deepEqual(filesWith(dir, '203.0.113.9'), []);

    job.finishedAt -= HOUR + 1;
    app.jobManager.sweep();
    assert.equal(app.jobManager.get(job.id), undefined);
    for (const trace of TRACES) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
    // The numbers stay, and they are all that stays.
    assert.deepEqual(readSteps(dir, 0).map((s) => s.step), ['queue', 'transcribe', 'convert', 'check', 'conversion']);
  });

  it('is gone too when the server was off at the end of the hour', async () => {
    const dir = tempDir();
    let app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    await app.close();

    app = await startApp(dir, { jobTtlMs: 0 });
    assert.equal(app.jobManager.get(job.id), undefined);
    for (const trace of TRACES) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
  });

  it('is gone too when the server died after the deletion and before it was out of the log', async () => {
    const [dir, dead] = [tempDir(), tempDir()];
    const app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    const other = new sqlite.DatabaseSync(join(dir, 'restrudel.db'));
    other.exec('PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON; DELETE FROM jobs');
    other.close();
    cpSync(dir, dead, { recursive: true }); // as a killed server leaves it: nothing was closed
    assert.notDeepEqual(filesWith(dead, TRACES[0]), [], 'the log of the database still has it');
    closing(openStore({ dataDir: dead }, notebook())).sweep({ jobs: [], answers: [], stepsBefore: 0 });
    for (const trace of TRACES) assert.deepEqual(filesWith(dead, trace), [], `"${trace}" is still there`);
  });

  it('is gone a minute later when somebody was reading the file, as `npm run stats` does', async () => {
    const dir = tempDir();
    const app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    const reader = new sqlite.DatabaseSync(join(dir, 'restrudel.db'), { readOnly: true });
    reader.exec('BEGIN; SELECT * FROM steps');
    job.finishedAt -= HOUR + 1;
    app.jobManager.sweep();
    assert.notDeepEqual(filesWith(dir, TRACES[0]), [], 'the reader is in the way');
    reader.close();
    app.jobManager.sweep();
    for (const trace of TRACES) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
  });

  it('is gone a minute later when the first try to delete it fails', async () => {
    const dir = tempDir();
    const app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    job.finishedAt -= HOUR + 1;

    const other = new sqlite.DatabaseSync(join(dir, 'restrudel.db'));
    other.exec('BEGIN IMMEDIATE'); // another program is writing: nobody else can
    app.jobManager.sweep();
    other.exec('ROLLBACK');
    other.close();
    assert.equal(app.jobManager.get(job.id), undefined, 'the server does not know it any more');
    assert.notDeepEqual(filesWith(dir, TRACES[0]), [], 'but the disk still has it');

    const going = app.jobManager.createJob(request({ prompt: 'one that stays' }));
    app.jobManager.sweep();
    for (const trace of TRACES.slice(0, 1)) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
    assert.notDeepEqual(filesWith(dir, 'one that stays'), []);
    await ended(going);
  });

  it('keeps the snippet from the browser only while it is needed', async () => {
    const app = await startApp(tempDir(), { mockDelayMs: 100 });
    // Never hand audio to assert.equal: to show where two values differ, it compares
    // them line by line, one line for each byte, and that takes gigabytes.
    const kept = ({ id }) => app.store.clipOf(id) !== null;
    const job = app.jobManager.createJob(request());
    assert.ok(app.store.clipOf(job.id)?.equals(makeTestWav(4)));
    await until('the notes', () => job.events);
    assert.ok(!kept(job), 'it is transcribed');
    const cancelled = app.jobManager.createJob(request());
    assert.ok(kept(cancelled));
    app.jobManager.cancel(cancelled.id);
    assert.ok(!kept(cancelled), 'nobody wants it any more');
  });

  it('is written when something changes, not with every progress message', async () => {
    const app = await startApp(tempDir());
    const { transcriber } = app.jobManager;
    app.jobManager.transcriber = {
      transcribe(wav, options) {
        for (let i = 0; i < 100; i += 1) options.onProgress(`${i} %`, i / 100);
        return transcriber.transcribe(wav, options);
      },
    };
    let messages = 0;
    app.jobManager.on('update', () => { messages += 1; });
    let writes = 0;
    const saveJob = app.store.saveJob.bind(app.store);
    app.store.saveJob = (...args) => { writes += 1; return saveJob(...args); };
    await ended(app.jobManager.createJob(request()));
    assert.ok(messages > 100);
    assert.equal(writes, 5, 'new, transcribing, notes, generating, done');
  });

  it('leaves its numbers for 90 days', async () => {
    const dir = tempDir();
    const app = await startApp(dir);
    const step = { job: randomUUID(), revision: 1, step: 'llm', ms: 1 };
    app.store.addStep({ ...step, startedAt: Date.now() - 91 * 24 * HOUR });
    app.store.addStep({ ...step, startedAt: Date.now() - 89 * 24 * HOUR });
    app.jobManager.sweep();
    assert.equal(readSteps(dir, 0).length, 1);
  });
});

describe('without a disk that works, conversions still do', () => {
  /** It cannot open: one line that says why, and then the same as without a data folder. */
  function refuses(dataDir, why, options) {
    const log = notebook();
    assert.equal(openStore({ dataDir }, log, options), NO_STORE);
    assert.equal(log.lines.length, 1, log.lines.join('\n'));
    assert.match(log.lines[0], /^error conversions are kept in memory only/);
    assert.match(log.lines[0], why);
  }

  it('no data folder is set', () => {
    const log = notebook();
    assert.equal(openStore({ dataDir: null }, log), NO_STORE);
    assert.match(log.lines.join(), /^info .*DATA_DIR/);
  });

  it('this Node has no node:sqlite', () => {
    refuses(tempDir(), /no node:sqlite, 22\.13 and newer do/, { sqlite: null });
  });

  it('the folder cannot be made', async () => {
    const file = join(tempDir(), 'file');
    writeFileSync(file, '');
    if (!noSqlite) refuses(join(file, 'data'), /ENOTDIR/);

    // One conversion to the end, over a real socket.
    const app = await startApp(join(file, 'data'));
    const { port } = app.server.address();
    const tab = await openTab(port);
    tab.ws.send(encodeJobCreate({ requestId: 'r1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const last = await tab.inbox.next((m) => m.type === 'job.result' || m.type === 'job.error');
    assert.equal(last.type, 'job.result', JSON.stringify(last));
    const health = await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
    assert.equal(health.storage, 'memory');
  });

  it('the folder or the file is write-protected', { skip: noSqlite }, () => {
    if (process.getuid?.() === 0) return; // nothing is, for root
    const dir = tempDir();
    chmodSync(dir, 0o500);
    refuses(dir, /EACCES/);
    chmodSync(dir, 0o700);
    openStore({ dataDir: dir }, notebook()).close();
    chmodSync(join(dir, 'restrudel.db'), 0o400);
    refuses(dir, /readonly/);
  });

  it('the file is damaged: a new one begins, because nobody could delete from this one after the hour', { skip: noSqlite }, () => {
    const good = tempDir();
    openStore({ dataDir: good }, notebook()).close();
    const firstPage = readFileSync(join(good, 'restrudel.db')).subarray(0, 4096);
    for (const [bytes, why] of [
      [Buffer.alloc(8192, 'My unreleased song.mp3 '), /not a database/],
      [Buffer.concat([firstPage, Buffer.alloc(16_384, 'My unreleased song.mp3 ')]), /malformed|corrupt/],
    ]) {
      const dir = tempDir();
      for (const end of ['', '-wal', '-shm']) writeFileSync(join(dir, `restrudel.db${end}`), bytes);
      const log = notebook();
      const store = closing(openStore({ dataDir: dir }, log));
      assert.equal(store.onDisk, true);
      assert.equal(log.lines.length, 1, log.lines.join('\n'));
      assert.match(log.lines[0], /^error .*restrudel\.db was damaged/);
      assert.match(log.lines[0], why);
      assert.deepEqual(filesWith(dir, 'My unreleased song.mp3'), []);
      assert.equal(store.addStep({ job: 'j', revision: 1, step: 'cut', startedAt: 1, ms: 1 }), true, 'and it works');
    }
  });

  it('a newer version of the server has written the file', { skip: noSqlite }, () => {
    const dir = tempDir();
    openStore({ dataDir: dir }, notebook()).close();
    const db = new sqlite.DatabaseSync(join(dir, 'restrudel.db'));
    db.exec('PRAGMA user_version = 99');
    db.close();
    refuses(dir, /newer version/);
  });

  it('the disk is full at the start', { skip: noSqlite }, () => {
    refuses(tempDir(), /full/, { sqlite: withFile((db) => db.exec('PRAGMA max_page_count = 1')) });
  });

  it('the disk fails later: said once, and once when it works again', { skip: noSqlite }, async () => {
    let file;
    const log = notebook();
    const store = closing(openStore({ dataDir: tempDir() }, log, { sqlite: withFile((db) => { file = db; }) }));
    const app = await startApp(null);
    app.jobManager.store = store;

    file.exec('PRAGMA query_only = ON');
    const job = app.jobManager.createJob(request());
    await ended(job);
    assert.equal(job.status, 'done', 'the conversion does not notice');
    assert.equal(store.works, false, 'but /healthz does');
    assert.equal(log.lines.length, 1, log.lines.join('\n'));
    assert.match(log.lines[0], /^error cannot write job .*readonly/);

    file.exec('PRAGMA query_only = OFF');
    assert.equal(store.saveJob(job), true);
    assert.ok(store.works);
    assert.equal(log.lines.length, 2);
    assert.match(log.lines[1], /^info .*works again/);
  });

  it('but one the server has died with does not go on when that cannot be written down', { skip: noSqlite }, async () => {
    const app = appIn(await leftBehind({ id: 'one', status: 'transcribing', gpuJob: 'gpu-1' }));
    app.store.saveJob = () => false;
    const gpu = [];
    app.jobManager.transcriber = { transcribe: async () => gpu.push('asked'), cancel: (id) => gpu.push(`cancel ${id}`) };
    await started(app);
    // Uncounted it would be tried after every crash, for ever, and it may be the reason for them.
    assert.equal(app.jobManager.get('one').error?.code, 'interrupted');
    assert.deepEqual(gpu, ['cancel gpu-1']);
  });

  /** node:sqlite, and the opened file goes through our hands first. */
  function withFile(change) {
    return {
      DatabaseSync: class extends sqlite.DatabaseSync {
        constructor(path) {
          super(path);
          change(this);
        }
      },
    };
  }
});

describe('the uploaded songs', { skip: noSqlite }, () => {
  it('are there again after a restart, and their hour goes on', async () => {
    const dir = tempDir();
    let app = await startApp(dir);
    const path = join(dir, 'uploads', `${song(app.store, { age: HOUR / 2 })}.wav`);
    await app.close();
    assert.ok(existsSync(path), 'the stop has not deleted it');

    app = await startApp(dir);
    assert.equal(app.uploads.count, 1);
    assert.equal(app.uploads.bytes, 128_044, 'it counts for the room on the disk');
    await app.close();

    app = await startApp(dir, { uploads: { dir: undefined, ttlMs: HOUR / 4 } });
    assert.equal(app.uploads.count, 0, 'half of its hour was over before: too old now, and a start cleans up at once');
    await until('the file to go', () => !existsSync(path));
    await app.close();
    app = await startApp(dir);
    assert.equal(app.uploads.count, 0, 'it is off the list, too');
  });

  it('are used again: the hour begins anew, also on the disk', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const id = song(store, { age: HOUR / 2 });
    store.close();
    const app = await startApp(dir);
    assert.equal(app.uploads.get(id).durationSec, 4);
    await app.close();
    const [kept] = openStore({ dataDir: dir }, notebook()).takeKept('uploads');
    assert.ok(Date.now() - kept.lastUsedAt < HOUR / 4);
  });

  it('are gone with a later sweep when the first try to delete them fails', async () => {
    if (process.getuid?.() === 0) return; // root may delete anywhere
    const dir = tempDir();
    const folder = join(dir, 'uploads');
    const store = openStore({ dataDir: dir }, notebook());
    song(store);
    store.close();
    const app = await startApp(dir);
    app.uploads.config = { ...app.uploads.config, uploads: { ttlMs: -1 } }; // now its hour is over

    const other = new sqlite.DatabaseSync(join(dir, 'restrudel.db'));
    other.exec('BEGIN IMMEDIATE'); // neither from the list …
    chmodSync(folder, 0o500); // … nor from the folder
    app.uploads.sweep();
    await delay(50);
    other.exec('ROLLBACK');
    chmodSync(folder, 0o700);
    const listed = () => other.prepare('SELECT count(*) AS n FROM uploads').get().n;
    assert.deepEqual([app.uploads.count, listed(), readdirSync(folder).length], [0, 1, 1]);

    app.uploads.sweep();
    assert.deepEqual([app.uploads.count, listed(), readdirSync(folder).length], [0, 0, 0]);
    other.close();
  });

  it('are gone when the server starts without its list: nobody could find them again', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    song(store);
    store.close();
    const db = new sqlite.DatabaseSync(join(dir, 'restrudel.db'));
    db.exec('PRAGMA user_version = 99'); // a newer version of the server wrote it
    db.close();
    writeFileSync(join(dir, 'uploads', 'notes.txt'), 'not ours');

    const app = await startApp(dir);
    assert.equal(app.store, NO_STORE);
    assert.deepEqual(readdirSync(join(dir, 'uploads')), ['notes.txt']);
  });

  it('are safe while they arrive, and one that cannot be saved to its end leaves nothing', async () => {
    const dir = tempDir();
    const folder = join(dir, 'uploads');
    const app = await startApp(dir);
    let fail;
    const full = new Promise((_, reject) => { fail = reject; });
    full.catch(() => {}); // on a busy machine it fails before the song has asked for its next part
    const body = Object.assign((async function* bytes() { yield Buffer.alloc(1000); await full; })(), { length: 2000 });
    const saving = app.uploads.save(body, { filename: 'song.mp3' });
    await until('the first bytes', () => readdirSync(folder).length === 1);
    app.uploads.sweep();
    assert.equal(readdirSync(folder).length, 1, 'a sweep takes it for a song that nobody wants');
    fail(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
    await assert.rejects(saving, { code: 'ENOSPC' });
    assert.deepEqual(readdirSync(folder), []);
    assert.equal(app.uploads.count, 0);
  });

  it('list and folder say the same after a start', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const lost = song(store);
    store.close();
    const folder = join(dir, 'uploads');
    rmSync(join(folder, `${lost}.wav`));
    writeFileSync(join(folder, `${randomUUID()}.mp3`), 'the server died while it was saving this one');
    writeFileSync(join(folder, 'notes.txt'), 'not ours');
    mkdirSync(join(folder, 'folder'));

    const app = await startApp(dir);
    assert.equal(app.uploads.count, 0, 'an entry without its file is of no use');
    assert.deepEqual(readdirSync(folder).sort(), ['folder', 'notes.txt'], 'only our own files are cleaned up');
    await app.close();
    assert.deepEqual(openStore({ dataDir: dir }, notebook()).takeKept('uploads'), []);
  });
});

describe('a song whose file is gone', { skip: noSqlite }, () => {
  // The page answers this error by sending the song again, and the visitor notices nothing.
  const lost = { code: 'upload_not_found', message: 'that upload has expired — pick the file again' };
  const source = (uploadId) => ({ wavBuffer: undefined, source: { uploadId, startSec: 0, endSec: 4 } });

  it('is a lost upload for a conversion that waits, and off the list', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const id = song(store);
    store.close();
    const app = await startApp(dir);
    assert.equal(app.uploads.count, 1);
    const job = app.jobManager.createJob(request(source(id)));
    rmSync(join(app.store.uploadDir, `${id}.wav`));
    await ended(job);
    assert.deepEqual(job.error, lost);
    assert.equal(app.uploads.count, 0);
  });

  it('is a lost upload for a conversion from before a restart', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const id = song(store);
    const app = await startApp(tempDir());
    const job = app.jobManager.createJob(request(source(id))); // only its fields are of interest
    store.saveJob({ ...job, status: 'queued', finishedAt: null, error: null });
    store.close();
    rmSync(join(dir, 'uploads', `${id}.wav`));

    const next = await startApp(dir);
    const back = next.jobManager.get(job.id);
    await ended(back);
    assert.deepEqual(back.error, lost);
  });
});

describe('the data folder', () => {
  it('belongs to the server that has the port: a second one, started by mistake, touches nothing', { skip: noSqlite }, async () => {
    const dir = tempDir();
    const first = await startApp(dir, { mockDelayMs: 60_000 });
    const job = first.jobManager.createJob(request());
    await until('the work to begin', () => job.status === 'transcribing');
    const beingSaved = join(dir, 'uploads', `${randomUUID()}.mp3`); // so it is not on the list yet
    writeFileSync(beingSaved, '');

    const second = appIn(dir);
    second.server.listen(first.server.address().port, '127.0.0.1');
    const [error] = await once(second.server, 'error');
    assert.equal(error.code, 'EADDRINUSE');
    assert.equal(second.jobManager.jobs.size, 0, 'or both would work on it');
    assert.ok(existsSync(beingSaved), 'or the first one would lose it');
  });

  it('is DATA_DIR, else the one of systemd, else there is none', () => {
    const dirOf = (env) => loadConfig(env).dataDir;
    assert.equal(dirOf({}), null);
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/restrudel' }), '/var/lib/restrudel');
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/one:/var/lib/two' }), '/var/lib/one');
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/restrudel', DATA_DIR: '/data' }), '/data');
  });

  it('is for the server alone', { skip: noSqlite }, () => {
    const dir = join(tempDir(), 'data');
    const umask = process.umask(0o022); // the usual one: others may read new files
    openStore({ dataDir: dir }, notebook()).close();
    process.umask(umask);
    const rights = (...path) => statSync(join(dir, ...path)).mode & 0o777;
    assert.deepEqual([rights(), rights('uploads'), rights('restrudel.db')], [0o700, 0o700, 0o600]);
  });
});
