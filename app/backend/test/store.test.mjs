// store.test.mjs — what is written to the disk, what never is, and that no
// conversion fails because of the disk. The restarts themselves, with processes
// that are really killed, are in restart.test.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { loadConfig } from '../src/config.mjs';
import { createApp } from '../src/server.mjs';
import { NO_STORE, openStore, readSteps } from '../src/store.mjs';
import {
  encodeJobCreate, fakeM2S, makeTestWav, noSqlite, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const sqlite = process.getBuiltinModule?.('node:sqlite');
const HOUR = 60 * 60 * 1000;

/** An app with its store in `dataDir` that converts in no time: nothing in it is real but the store. */
async function startApp(dataDir, overrides = {}) {
  const app = createApp(testConfig({
    dataDir,
    uploads: { dir: undefined }, // the one in `dataDir`
    transcriber: 'mock',
    defaultCodegen: 'm2s',
    ...fakeM2S(),
    dataGenDir: '/nonexistent', // no engine to check the code with
    logLevel: 'error',
    ...overrides,
  }));
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  return app;
}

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
    await app.close();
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
    await app.close();
  });

  it('is gone too when the server was off at the end of the hour', async () => {
    const dir = tempDir();
    let app = await startApp(dir);
    const job = app.jobManager.createJob(request());
    await ended(job);
    await app.close();

    app = await startApp(dir, { jobTtlMs: 0 });
    assert.equal(app.jobManager.get(job.id), undefined);
    app.jobManager.sweep();
    for (const trace of TRACES) assert.deepEqual(filesWith(dir, trace), [], `"${trace}" is still there`);
    await app.close();
  });

  it('keeps the snippet from the browser only while it is needed', async () => {
    const app = await startApp(tempDir(), { mockDelayMs: 100 });
    const job = app.jobManager.createJob(request());
    assert.ok(app.store.clipOf(job.id)?.equals(makeTestWav(4)));
    await until('the notes', () => job.events);
    assert.equal(app.store.clipOf(job.id), null, 'it is transcribed');
    const cancelled = app.jobManager.createJob(request());
    app.jobManager.cancel(cancelled.id);
    assert.equal(app.store.clipOf(cancelled.id), null, 'nobody wants it any more');
    await app.close();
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
    await app.close();
  });

  it('leaves its numbers for 90 days', async () => {
    const dir = tempDir();
    const app = await startApp(dir);
    const step = { job: randomUUID(), revision: 1, step: 'llm', ms: 1 };
    app.store.addStep({ ...step, startedAt: Date.now() - 91 * 24 * HOUR });
    app.store.addStep({ ...step, startedAt: Date.now() - 89 * 24 * HOUR });
    app.jobManager.sweep();
    assert.equal(readSteps(dir, 0).length, 1);
    await app.close();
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
    tab.close();
    await app.close();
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

  it('the file is damaged', { skip: noSqlite }, async () => {
    const dir = tempDir();
    const path = join(dir, 'restrudel.db');
    writeFileSync(path, Buffer.alloc(8192, 'not a database '));
    refuses(dir, /not a database/);
    assert.match(readFileSync(path, 'latin1'), /^not a database/, 'it is left as it is');
  });

  it('the file is damaged further inside', { skip: noSqlite }, () => {
    const dir = tempDir();
    openStore({ dataDir: dir }, notebook()).close();
    const path = join(dir, 'restrudel.db');
    writeFileSync(path, readFileSync(path).fill(0xff, 4096)); // only the first page is still good
    refuses(dir, /malformed|corrupt/);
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
    const store = openStore({ dataDir: tempDir() }, log, { sqlite: withFile((db) => { file = db; }) });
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
    await app.close();
    store.close();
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
  const probe = { durationSec: 4, codec: 'pcm_s16le', channels: 1, sampleRate: 16000, format: 'wav' };

  it('are there again after a restart, and their hour goes on', async () => {
    const dir = tempDir();
    let app = await startApp(dir);
    const id = randomUUID();
    const file = `${id}.wav`;
    const path = join(dir, 'uploads', file);
    writeFileSync(path, makeTestWav(4));
    app.store.saveUpload({ id, file, filename: 'My song.wav', bytes: 128_044, probe, lastUsedAt: Date.now() - HOUR / 2 });
    await app.close();
    assert.ok(existsSync(path), 'the stop has not deleted it');

    app = await startApp(dir);
    assert.equal(app.uploads.count, 1);
    assert.equal(app.uploads.bytes, 128_044, 'it counts for the room on the disk');
    app.uploads.config.uploads.ttlMs = HOUR / 4;
    app.uploads.sweep();
    assert.equal(app.uploads.count, 0, 'half of its hour was over before the restart');
    await until('the file to go', () => !existsSync(path));
    await app.close();
    app = await startApp(dir);
    assert.equal(app.uploads.count, 0);
    await app.close();
  });

  it('are used again: the hour begins anew, also on the disk', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const id = randomUUID();
    writeFileSync(join(dir, 'uploads', id), '');
    store.saveUpload({ id, file: id, filename: null, bytes: 1, probe, lastUsedAt: Date.now() - HOUR / 2 });
    store.close();
    const app = await startApp(dir);
    assert.equal(app.uploads.get(id).durationSec, 4);
    await app.close();
    const [kept] = openStore({ dataDir: dir }, notebook()).takeKept('uploads');
    assert.ok(Date.now() - kept.lastUsedAt < HOUR / 4);
  });

  it('list and folder say the same after a start', async () => {
    const dir = tempDir();
    const store = openStore({ dataDir: dir }, notebook());
    const lost = randomUUID();
    store.saveUpload({ id: lost, file: `${lost}.wav`, filename: null, bytes: 1, probe, lastUsedAt: Date.now() });
    store.close();
    const folder = join(dir, 'uploads');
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

describe('the data folder', () => {
  it('is DATA_DIR, else the one of systemd, else there is none', () => {
    const dirOf = (env) => loadConfig(env).dataDir;
    assert.equal(dirOf({}), null);
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/restrudel' }), '/var/lib/restrudel');
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/one:/var/lib/two' }), '/var/lib/one');
    assert.equal(dirOf({ STATE_DIRECTORY: '/var/lib/restrudel', DATA_DIR: '/data' }), '/data');
  });

  it('is for the server alone', { skip: noSqlite }, () => {
    const dir = join(tempDir(), 'data');
    openStore({ dataDir: dir }, notebook()).close();
    for (const path of [dir, join(dir, 'uploads')]) assert.equal(statSync(path).mode & 0o777, 0o700);
  });
});
