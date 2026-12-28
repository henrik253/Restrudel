// store.mjs — what outlives the process: the conversions, the list of uploaded
// songs, and one row of numbers per step. One SQLite file through node:sqlite,
// which is part of Node from 22.13 on.
//
//   * A conversion never fails because of this file. If it cannot be opened (an
//     old Node, no permission, a full disk), the server says so once and works
//     from memory. If a write fails later, the conversion goes on all the same.
//     A damaged file goes and a new one begins: nobody could delete from it what
//     has to go after the hour.
//   * What belongs to a visitor is gone after the hour: the name of the song, the
//     guidance, the snippet, the notes, the code. "Gone" means overwritten, not
//     only marked as free. (The song is a file of its own, uploads.mjs deletes
//     it.) What cannot be deleted at that moment goes with a later sweep: the
//     list in the server's memory decides. The numbers stay longer, so they hold
//     nothing of it.
//   * The visitor's network address is never written down, not even hashed.
//   * The answers of the example songs (examples.mjs) are nobody's: they stay.
//   * Writes are small and happen only when something changes. They block the
//     process: a change of status for about 0.1 ms, a snippet for 5 ms.
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { MONTH_MS } from './budget.mjs';

const FILE = 'restrudel.db';
/** SQLite's own codes for a file that is broken, or none of its own. */
const DAMAGED = [11, 26];

/** Where the songs are, in the data folder. */
export const uploadsIn = (dataDir) => join(dataDir, 'uploads');

/**
 * One entry per version of the file. An entry that has been on a server never
 * changes: add the next one, and openStore() brings an older file up to date.
 */
const SCHEMA = [
  `CREATE TABLE jobs (
     id          TEXT PRIMARY KEY,
     status      TEXT NOT NULL,
     revision    INTEGER NOT NULL,
     started_at  INTEGER NOT NULL,  -- when this revision was asked for
     finished_at INTEGER,           -- null while it is going
     tempo_bpm   REAL,
     gpu_job     TEXT,              -- the GPU's own id, while it is transcribing
     crashes     INTEGER NOT NULL,  -- how often the server died during this revision
     parked      INTEGER NOT NULL,  -- 1: the server was stopped, it did not die
     request     TEXT NOT NULL,     -- JSON: what the visitor asked for
     error       TEXT               -- JSON: {code, message}
   ) STRICT;
   -- The big things of a job have rows of their own, so that a change of its
   -- status does not write them again.
   CREATE TABLE job_parts (
     job  TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
     part TEXT NOT NULL,            -- clip (a WAV), notes (JSON), result (JSON)
     body BLOB NOT NULL,
     PRIMARY KEY (job, part)
   ) STRICT;
   CREATE TABLE uploads (
     id           TEXT PRIMARY KEY,
     file         TEXT NOT NULL,    -- its name in the upload folder
     filename     TEXT,             -- its name on the visitor's device
     bytes        INTEGER NOT NULL,
     probe        TEXT NOT NULL,    -- JSON: length, codec, channels, sample rate
     last_used_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE steps (
     id               INTEGER PRIMARY KEY,
     job              TEXT NOT NULL,
     revision         INTEGER NOT NULL,
     step             TEXT NOT NULL,
     started_at       INTEGER NOT NULL,
     ms               INTEGER NOT NULL,
     error            TEXT,         -- a code, never a message; null: it worked
     model            TEXT,         -- the version that really ran
     tokens_in        INTEGER,
     tokens_out       INTEGER,
     stop_reason      TEXT,
     gpu_delay_ms     INTEGER,      -- RunPod's delayTime and executionTime
     gpu_execution_ms INTEGER,
     worker           TEXT,         -- JSON: the GPU worker's own timings
     usd_estimate     REAL          -- null: not known, which is not the same as 0
   ) STRICT;
   CREATE INDEX steps_by_time ON steps (started_at);`,
  `CREATE TABLE answers (
     key       TEXT PRIMARY KEY,    -- which song, part and way to convert, see examples.mjs
     converter TEXT NOT NULL,       -- what made it, to see when that is out of date
     made_at   INTEGER NOT NULL,
     body      TEXT NOT NULL        -- JSON: notes, tempo, timings, result
   ) STRICT;`,
];

/**
 * What the visitor asked for. A new option of a conversion belongs in this list,
 * otherwise a restart forgets it (test/store.test.mjs notices).
 */
const REQUEST = ['prompt', 'codegen', 'model', 'peakDb', 'bpmHint', 'tempoFixed', 'snippet', 'source', 'answerKey', 'edit'];

/**
 * What has cost something and ended after a moment, as budget.mjs reads it. Two
 * kinds of steps can have a cost that nobody knows.
 */
const COSTS = `SELECT step, started_at AS startedAt, ms, error, usd_estimate AS usd FROM steps
  WHERE (usd_estimate > 0 OR step IN ('transcribe', 'llm')) AND started_at + ms > ? ORDER BY id`;
const aMonthAgo = () => Date.now() - MONTH_MS;

const orNull = (value) => value ?? null; // `undefined` cannot be written
const whole = (value) => (Number.isFinite(value) ? Math.round(value) : null);
const json = (value) => (value === null || value === undefined ? null : JSON.stringify(value));
const parsed = (text) => (text === null ? null : JSON.parse(text));

/** INSERT, or change the row that is there (REPLACE would delete it, and its parts with it). */
const upsert = (table, columns) => `INSERT INTO ${table} (${columns}) VALUES (${columns.map((c) => `:${c}`)})
  ON CONFLICT (id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`)}`;

/** Bring the file to the newest version. Always writes, so a write-protected or full disk shows here. */
function migrate(db) {
  db.exec('BEGIN IMMEDIATE');
  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  if (version > SCHEMA.length) {
    throw new Error(`a newer version of the server wrote it (schema ${version}, this one knows ${SCHEMA.length})`);
  }
  for (const next of SCHEMA.slice(version)) db.exec(next);
  db.exec(`PRAGMA user_version = ${SCHEMA.length}; COMMIT`);
}

class DiskStore {
  onDisk = true;
  #db;
  #log;
  #sql;
  #kept;
  /** The last write failed. Said once, and once again when it works. */
  #failing = false;
  /** Something was deleted and can still be read in the write-ahead log. Who knows, after a start. */
  #remains = true;

  constructor(db, { uploadDir, log }) {
    // WAL + NORMAL: a write does not wait for the disk. Killing the process loses
    // nothing, a power cut at most the last seconds. secure_delete overwrites
    // what is deleted.
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
             PRAGMA secure_delete = ON; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 250;`);
    migrate(db);
    this.#db = db;
    this.#log = log;
    this.uploadDir = uploadDir;
    this.#sql = {
      saveJob: db.prepare(upsert('jobs', ['id', 'status', 'revision', 'started_at', 'finished_at',
        'tempo_bpm', 'gpu_job', 'crashes', 'parked', 'request', 'error'])),
      part: db.prepare('SELECT body FROM job_parts WHERE job = ? AND part = ?'),
      savePart: db.prepare('INSERT INTO job_parts VALUES (?, ?, ?) ON CONFLICT (job, part) DO UPDATE SET body = excluded.body'),
      deletePart: db.prepare('DELETE FROM job_parts WHERE job = ? AND part = ?'),
      saveUpload: db.prepare(upsert('uploads', ['id', 'file', 'filename', 'bytes', 'probe', 'last_used_at'])),
      deleteUpload: db.prepare('DELETE FROM uploads WHERE id = ?'),
      deleteJob: db.prepare('DELETE FROM jobs WHERE id = ?'),
      keepJobs: db.prepare('DELETE FROM jobs WHERE id NOT IN (SELECT value FROM json_each(?))'),
      keepUploads: db.prepare('DELETE FROM uploads WHERE id NOT IN (SELECT value FROM json_each(?))'),
      saveAnswer: db.prepare('INSERT OR REPLACE INTO answers VALUES (?, ?, ?, ?)'),
      keepAnswers: db.prepare('DELETE FROM answers WHERE key NOT IN (SELECT value FROM json_each(?))'),
      addStep: db.prepare(`INSERT INTO steps (job, revision, step, started_at, ms, error, model, tokens_in, tokens_out,
          stop_reason, gpu_delay_ms, gpu_execution_ms, worker, usd_estimate)
        VALUES (:job, :revision, :step, :started_at, :ms, :error, :model, :tokens_in, :tokens_out,
          :stop_reason, :gpu_delay_ms, :gpu_execution_ms, :worker, :usd_estimate)`),
      deleteSteps: db.prepare('DELETE FROM steps WHERE started_at < ?'),
    };
    // Read now and not later: a damaged file shows up while there is still the
    // choice to work without it.
    this.#kept = {
      jobs: this.#readJobs(),
      uploads: this.#readUploads(),
      answers: this.#readAnswers(),
      costs: db.prepare(COSTS).all(aMonthAgo()),
    };
  }

  /** Do the writes work at the moment? For /healthz. */
  get works() {
    return !this.#failing;
  }

  // ---------------------------------------------------------------- jobs ---

  /**
   * Write a job down as it is now.
   * @param {object} job as in jobs.mjs; its `visitor` stays out on purpose
   * @param {{clip?: Buffer|null, notes?: object, result?: object}} parts
   *   what has changed besides the status; null deletes
   * @returns {boolean} is it safe on the disk?
   */
  saveJob(job, parts = {}) {
    return this.#write(`job ${job.id}`, () => {
      this.#sql.saveJob.run({
        id: job.id,
        status: job.status,
        revision: job.revision,
        started_at: job.startedAt,
        finished_at: job.finishedAt,
        tempo_bpm: job.tempoBpm,
        gpu_job: job.gpuJob,
        crashes: job.crashes,
        parked: job.parked ? 1 : 0,
        request: json(Object.fromEntries(REQUEST.map((name) => [name, job[name]]))),
        error: json(job.error),
      });
      const { clip, notes, result } = parts;
      if (clip === null) this.#gone(this.#sql.deletePart.run(job.id, 'clip'));
      if (clip) this.#sql.savePart.run(job.id, 'clip', clip);
      if (notes) this.#sql.savePart.run(job.id, 'notes', Buffer.from(json(notes)));
      // The notes are in the result as well, but they are written only once.
      if (result) this.#sql.savePart.run(job.id, 'result', Buffer.from(json({ ...result, events: undefined })));
    });
  }

  /** This one goes before its hour is over. */
  deleteJob(id) {
    return this.#write(`job ${id}`, () => this.#gone(this.#sql.deleteJob.run(id)));
  }

  /** The snippet the browser cut for this job, until its transcription is through. */
  clipOf(jobId) {
    const row = this.#sql.part.get(jobId, 'clip');
    return row ? Buffer.from(row.body) : null;
  }

  #readJobs() {
    const part = (job, name) => {
      const row = this.#sql.part.get(job, name);
      return row ? parsed(Buffer.from(row.body).toString()) : null;
    };
    return this.#db.prepare('SELECT * FROM jobs ORDER BY started_at').all().map((row) => {
      const request = parsed(row.request);
      const notes = part(row.id, 'notes');
      const result = part(row.id, 'result');
      return {
        id: row.id,
        status: row.status,
        revision: row.revision,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        tempoBpm: row.tempo_bpm,
        gpuJob: row.gpu_job,
        crashes: row.crashes,
        parked: row.parked === 1,
        ...Object.fromEntries(REQUEST.map((name) => [name, orNull(request[name])])),
        error: parsed(row.error),
        events: notes?.events ?? null,
        transcriberMeta: notes?.transcriberMeta ?? null,
        timings: { ...(result?.timings ?? notes?.timings) },
        result: result && { ...result, events: notes?.events ?? [] },
      };
    });
  }

  // ------------------------------------------------------------- uploads ---

  saveUpload(entry) {
    return this.#write(`upload ${entry.id}`, () => this.#sql.saveUpload.run({
      id: entry.id,
      file: entry.file,
      filename: entry.filename,
      bytes: entry.bytes,
      probe: json(entry.probe),
      last_used_at: entry.lastUsedAt,
    }));
  }

  deleteUpload(id) {
    return this.#write(`upload ${id}`, () => this.#gone(this.#sql.deleteUpload.run(id)));
  }

  /** Every other upload goes: its hour is over, or its file is gone. */
  keepUploads(ids) {
    return this.#write('the list of uploads', () => this.#gone(this.#sql.keepUploads.run(json(ids))));
  }

  #readUploads() {
    return this.#db.prepare('SELECT * FROM uploads').all().map((row) => {
      const probe = parsed(row.probe);
      return {
        id: row.id,
        file: row.file,
        filename: row.filename,
        bytes: row.bytes,
        durationSec: probe.durationSec,
        probe,
        lastUsedAt: row.last_used_at,
      };
    });
  }

  // ------------------------------------------------------------- answers ---

  /** The answer of an example song, in the place of the one before (examples.mjs). */
  saveAnswer({ key, converter, madeAt, ...body }) {
    return this.#write(`the answer of ${key}`, () => this.#sql.saveAnswer.run(key, converter, madeAt, json(body)));
  }

  #readAnswers() {
    return this.#db.prepare('SELECT * FROM answers').all().map((row) => ({
      key: row.key, converter: row.converter, madeAt: row.made_at, ...parsed(row.body),
    }));
  }

  /**
   * What the last process has left behind. Handed out once: whoever takes it is
   * the one who forgets it after its hour.
   * @param {'jobs'|'uploads'|'answers'|'costs'} what
   */
  takeKept(what) {
    const kept = this.#kept[what];
    this.#kept[what] = [];
    return kept;
  }

  // ------------------------------------------------------------- numbers ---

  /** How one step went (lib/measure.mjs). Codes and numbers only: this outlives the job. */
  addStep(row) {
    return this.#write(`the numbers of ${row.step}`, () => this.#sql.addStep.run({
      job: row.job,
      revision: row.revision,
      step: row.step,
      started_at: row.startedAt,
      ms: row.ms,
      error: orNull(row.error),
      model: orNull(row.model),
      tokens_in: whole(row.tokensIn),
      tokens_out: whole(row.tokensOut),
      stop_reason: orNull(row.stopReason),
      gpu_delay_ms: whole(row.gpuDelayMs),
      gpu_execution_ms: whole(row.gpuExecutionMs),
      worker: json(row.worker),
      usd_estimate: orNull(row.usd),
    }));
  }

  // -------------------------------------------------------------- upkeep ---

  /**
   * Once a minute: every conversion goes that is not one of `jobs` (their ids),
   * every answer that is not one of `answers` (their keys), and numbers from
   * before `stepsBefore`. What was deleted since the last time leaves the
   * write-ahead log as well.
   */
  sweep({ jobs, answers, stepsBefore }) {
    this.#write('the sweep', () => {
      this.#gone(this.#sql.keepJobs.run(json(jobs)));
      this.#sql.keepAnswers.run(json(answers));
      this.#sql.deleteSteps.run(stepsBefore);
    });
    if (!this.#remains) return;
    this.#attempt('the sweep', () => {
      // Somebody who is reading the file (npm run stats) is in the way: next minute, then.
      const { busy } = this.#db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      this.#remains = busy !== 0;
    });
  }

  close() {
    try {
      this.#db.close();
    } catch { /* closed already */ }
  }

  #gone({ changes }) {
    if (changes > 0) this.#remains = true;
  }

  /** All of it or nothing. */
  #write(what, change) {
    return this.#attempt(what, () => {
      this.#db.exec('BEGIN IMMEDIATE');
      try {
        change();
        this.#db.exec('COMMIT');
      } catch (e) {
        // A full disk has ended the transaction already; then there is nothing to undo.
        try { this.#db.exec('ROLLBACK'); } catch { /* see above */ }
        throw e;
      }
    });
  }

  /** Never an exception, whatever happens to the disk. */
  #attempt(what, work) {
    try {
      work();
    } catch (e) {
      if (!this.#failing) {
        this.#log?.error(`cannot write ${what} to the disk (${e.message}). Conversions go on, but a restart would lose them`);
      }
      this.#failing = true;
      return false;
    }
    if (this.#failing) this.#log?.info('writing to the disk works again');
    this.#failing = false;
    return true;
  }
}

/** The same without a disk: nothing is kept, and a restart begins with nothing. */
export const NO_STORE = Object.freeze({
  onDisk: false,
  works: false,
  uploadDir: null,
  saveJob: () => false,
  deleteJob: () => false,
  clipOf: () => null,
  saveUpload: () => false,
  deleteUpload: () => false,
  keepUploads: () => false,
  saveAnswer: () => false,
  takeKept: () => [],
  addStep: () => false,
  sweep: () => {},
  close: () => {},
});

/** node:sqlite, or undefined on a Node without it (an import would end the process there). */
const builtinSqlite = () => process.getBuiltinModule?.('node:sqlite');

/**
 * Open the store in config.dataDir, or say in one line why there is none.
 * @returns {DiskStore | typeof NO_STORE}
 */
export function openStore(config, log, { sqlite = builtinSqlite() } = {}) {
  const dir = config.dataDir;
  if (!dir) {
    log?.info('conversions are kept in memory only: no DATA_DIR is set');
    return NO_STORE;
  }
  const path = join(dir, FILE);
  const open = () => {
    let db;
    try {
      if (!sqlite) throw new Error(`Node ${process.version} has no node:sqlite, 22.13 and newer do`);
      const uploadDir = uploadsIn(dir);
      mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
      db = new sqlite.DatabaseSync(path);
      chmodSync(path, 0o600); // its log gets the same rights
      return new DiskStore(db, { uploadDir, log });
    } catch (e) {
      try { db?.close(); } catch { /* it never opened */ }
      throw e;
    }
  };
  try {
    try {
      return open();
    } catch (e) {
      if (!DAMAGED.includes(e.errcode & 0xff)) throw e;
      for (const part of ['', '-wal', '-shm']) rmSync(path + part, { force: true });
      const store = open();
      log?.error(`${path} was damaged (${e.message}). A new one begins: the conversions of the last hour are lost, and the numbers`);
      return store;
    }
  } catch (e) {
    log?.error(`conversions are kept in memory only, a restart loses them: cannot use ${path} (${e.message})`);
    return NO_STORE;
  }
}

/** For `npm run stats`: reads next to a running server and changes nothing. */
function readBeside(dir, sql, ...args) {
  const sqlite = builtinSqlite();
  if (!sqlite) throw new Error(`Node ${process.version} has no node:sqlite, 22.13 and newer do`);
  const db = new sqlite.DatabaseSync(join(dir, FILE), { readOnly: true });
  try {
    return db.prepare(sql).all(...args);
  } finally {
    db.close();
  }
}

/** The rows of `steps` since a moment. */
export const readSteps = (dir, since) => readBeside(dir, 'SELECT * FROM steps WHERE started_at >= ? ORDER BY id', since);

/** What the limits in dollars count: the costs of the last 30 days. */
export const readCosts = (dir) => readBeside(dir, COSTS, aMonthAgo());
