// run.mjs — many songs, one after the other, on the same way as on the website, into a folder:
//
//   run.json      what was asked: version, models, settings, songs. No keys, no addresses
//   report.txt    one line per song, for people (report.mjs)
//   rows.json     the same and more, for programs
//   songs/<id>/   notes.json and notes.mid (what the model has heard), code.js
//   state/        what is needed to go on after a stop. `npm run stats -- --dir RUN/state` reads it, too
//
// There is no second converter here. A run is a job manager of its own (jobs.mjs) with a store of its own
// (store.mjs), so the steps, their limits, the retries and going on after a stop are those of the server. It has no
// port, touches neither the folder nor the budget of a server, and is at the model with one song at a time.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { Budget, chargeOf, HOLD } from './budget.mjs';
import { JobManager, OUR_FAULT, typedTempo } from './jobs.mjs';
import { probeAudio } from './lib/audio.mjs';
import { createLogger } from './lib/log.mjs';
import { midiOf } from './lib/midi.mjs';
import { runCommand } from './lib/subprocess.mjs';
import { createLlmClient } from './llm/client.mjs';
import { createTranscriber, MODELS } from './models.mjs';
import { CODEGEN, wrongPart } from './protocol.mjs';
import { differences, report } from './report.mjs';
import { openStore, readSteps } from './store.mjs';

const fingerprint = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16);

/** All of it or nothing, also when the machine goes off in the middle. */
function put(path, content) {
  writeFileSync(`${path}.new`, content);
  renameSync(`${path}.new`, path);
}
const putJson = (path, value) => put(path, `${JSON.stringify(value, null, 1)}\n`);

// --------------------------------------------------------- what is asked ---

const isText = (x) => typeof x === 'string' && x.trim() !== '';

/** What a list can say of a song, when that is right, and how to say what it has to be. */
const FIELDS = {
  id: [(x) => isText(x) && /^[a-z0-9][a-z0-9-]*$/.test(x), 'a name of small letters, digits and hyphens'],
  file: [isText, 'the path of a recording, seen from the list'],
  start: [(x) => Number.isFinite(x) && x >= 0, 'a second of the recording'],
  length: [(x) => Number.isFinite(x) && x > 0, 'a number of seconds'],
  tempo: [(x) => typedTempo(x).tempoFixed === true, 'beats a minute, from 40 to 260'],
  prompt: [(x) => isText(x) && x.length <= 2000, 'what a visitor would type, 2000 characters at most'],
  locked: [(x) => typeof x === 'boolean', 'true or false'],
};

function problemsOf(song, i, list) {
  const name = isText(song?.id) ? song.id : `song ${i + 1}`;
  const wrong = Object.entries(FIELDS)
    .filter(
      ([field, [isRight]]) => (field in Object(song) || field === 'id' || field === 'file') && !isRight(song?.[field]),
    )
    .map(([field, [, what]]) => `${name}: "${field}" has to be ${what}`);
  // A word that nobody reads is a mistake. "lock": true would put a locked song among the others.
  const unknown = Object.keys(Object(song))
    .filter((field) => !FIELDS[field])
    .map((field) => `${name}: nobody knows "${field}". There are: ${Object.keys(FIELDS).join(', ')}`);
  const twice = list.findIndex((other) => other?.id === song?.id) < i ? [`${name} is on the list twice`] : [];
  return [...wrong, ...unknown, ...twice];
}

/** @throws one line for each problem, so that all of them can be corrected at once */
function refuse(problems) {
  if (problems.length) throw new Error(problems.join('\n'));
}

/**
 * The songs of a list that have their turn: the locked ones or the others, never both.
 * @returns {{songs: object[], leftOut: number}}
 */
export function chosen(list, { locked = false } = {}) {
  if (!Array.isArray(list) || !list.length)
    throw new Error(
      'A list of songs is JSON: [{"id": "my-song", "file": "my-song.mp3", "start": 30, "length": 10}, …]',
    );
  refuse(list.flatMap(problemsOf));
  const songs = list
    .filter((song) => (song.locked === true) === locked)
    .map((song) => ({ id: song.id, file: song.file, start: 0, length: 10, ...song }));
  return { songs, leftOut: list.length - songs.length };
}

/**
 * Are the recordings there, and the parts within them? Asked of all before anything is paid.
 * @param {string} folder that the paths are seen from
 * @returns {Promise<{songs: object[], paths: Map<string, string>}>} `songs` as run.json has them: without folders, and
 *   with a fingerprint of the recording, so that two runs know whether they had the same
 */
export async function recordings(songs, folder, config) {
  const problems = [];
  const paths = new Map();
  const found = [];
  for (const song of songs) {
    const path = resolve(folder, song.file);
    try {
      if (!existsSync(path)) throw new Error(`there is no ${path}`);
      const { durationSec } = await probeAudio(path, { ffprobeBin: config.uploads.ffprobeBin });
      const wrong = wrongPart(song.start, song.start + song.length, durationSec, config.limits);
      if (wrong) throw new Error(wrong.message);
      paths.set(song.id, path);
      found.push({ ...song, file: basename(path), audio: fingerprint(readFileSync(path)) });
    } catch (e) {
      problems.push(`${song.id}: ${e.message}`);
    }
  }
  refuse(problems);
  return { songs: found, paths };
}

/**
 * Which version of the program is this? The commit, and when files have changed since then, a fingerprint of the
 * changes: two tries without a commit in between are two versions.
 */
export async function versionOf({ repoRoot, version }) {
  const git = async (...args) => (await runCommand('git', ['-C', repoRoot, ...args])).stdout.trim();
  try {
    const commit = await git('rev-parse', '--short=10', 'HEAD');
    const changes = `${await git('status', '--porcelain')}${await git('diff', 'HEAD')}`;
    return changes ? `${commit}+${fingerprint(changes).slice(0, 8)}` : commit;
  } catch {
    return version; // a copy without git
  }
}

/** The settings that decide what comes out. Named one by one: next to them in `config` are the keys. */
export function settingsOf({ transcriber, runpod, llm }, { codegen, model }) {
  const { modelVersion, baseModelVersion, classifierEnabled } = runpod;
  return {
    listening: {
      transcriber,
      ...(MODELS[transcriber].where ? { model, modelVersion, baseModelVersion, classifierEnabled } : {}),
    },
    writing: {
      codegen,
      ...(codegen === CODEGEN.M2S ? {} : { ai: llm.provider === 'fake' ? 'fake' : llm.model, effort: llm.effort }),
    },
  };
}

/** What one song can cost at most, in US dollars. Notes that are there, and models without a price, cost nothing. */
export function mostUsd({ transcriber, llm }, { codegen, stored = false }) {
  if (!stored && MODELS[transcriber].usdPerHour > 0) return HOLD.conversion;
  return codegen === CODEGEN.M2S || llm.provider === 'fake' ? 0 : HOLD.rewrite;
}

// --------------------------------------------------- what is there already ---

/**
 * A run that was begun.
 * @returns {{name: string, run: object, rows: object[], notes: (id: string) => object|null, code: (id: string) => string|null}}
 *   `notes`: what the model has heard in a song, {tempoBpm, events, transcriberMeta}
 */
export function readRun(dir) {
  const read = (...path) => (existsSync(join(dir, ...path)) ? readFileSync(join(dir, ...path), 'utf8') : null);
  const json = (...path) => JSON.parse(read(...path));
  const run = json('run.json');
  if (!run) throw new Error(`There is no run in ${dir}`);
  return {
    name: basename(dir),
    run,
    rows: json('rows.json') ?? [],
    notes: (id) => json('songs', id, 'notes.json'),
    code: (id) => read('songs', id, 'code.js'),
  };
}

// --------------------------------------------------------------- the run ---

const LISTENING = ['cut', 'queue', 'transcribe'];

/** One song in numbers. `steps`: its rows in the store. */
function rowOf(id, { status, error, events, transcriberMeta, result }, steps, usdPerHour) {
  const seconds = {};
  let usd = 0;
  for (const { step, ms, error: code, usd_estimate: known } of steps) {
    if (step === 'conversion') continue; // all of them, and the time in which the run stood still
    seconds[step] = Math.round((seconds[step] ?? 0) * 1000 + ms) / 1000;
    usd += chargeOf({ step, ms, error: code, usd: known }, usdPerHour);
  }
  const sum = (isOne) => {
    const parts = Object.entries(seconds)
      .filter(([step]) => isOne(step))
      .map(([, s]) => s);
    return parts.length ? Math.round(1000 * parts.reduce((a, b) => a + b, 0)) / 1000 : null;
  };
  return {
    id,
    status,
    error: error?.code ?? null,
    model: transcriberMeta?.modelVersion ?? null, // the checkpoint that has listened
    tempo: result?.tempoBpm ?? null,
    heard: events?.length ?? null,
    written: result?.meta.notes ?? null, // so many notes the code plays
    codegen: result?.codegen ?? null, // the way that was gone in the end
    cleanUp: result?.meta.cleanUp ?? null, // what the comparison said of the AI's code (codegen/polish.mjs)
    letters: result?.code.length ?? null,
    listening: sum((step) => LISTENING.includes(step)),
    writing: sum((step) => !LISTENING.includes(step)),
    seconds,
    usd: Math.round(1e6 * usd) / 1e6,
  };
}

/** Only one program may work in a folder: two would pay twice. The lock ends with the process, however that ends. */
function lockOf(dir) {
  const db = new DatabaseSync(join(dir, 'lock.db'));
  try {
    db.exec('BEGIN EXCLUSIVE');
    return db;
  } catch {
    db.close();
    throw new Error('Another program is working in this folder.');
  }
}

/**
 * Begin a run, or go on with the one that is in the folder. Nothing is converted before go().
 *
 * @param {object} what
 * @param {object} what.config as the server has it. Its folder, its limits and its places are not used
 * @param {string} what.out the folder of the run
 * @param {object} what.asked {version, listening, writing, notesOf, locked, leftOut, songs}, for run.json
 * @param {Map<string, string>} [what.paths] song -> its recording
 * @param {object} [what.stored] an earlier run (readRun): its notes are taken, and nobody listens
 * @param {number} what.limitUsd so much this run may cost, all its beginnings together
 */
export function openRun({ config: given, out, asked: today, paths = new Map(), stored = null, limitUsd }) {
  const state = join(out, 'state');
  const config = {
    ...given,
    dataDir: state,
    atOnce: 1,
    jobTtlMs: Infinity,
    numbersTtlMs: Infinity,
    // Two windows with the same limit: the longer one counts everything of the last 30 days.
    limits: { ...given.limits, enabled: true, usdPerDay: limitUsd, usdPerMonth: limitUsd, usdPerVisitor: limitUsd },
  };
  const file = (name) => join(out, name);
  const asked = JSON.parse(JSON.stringify(today));
  const earlier = existsSync(file('run.json')) ? readRun(out) : null;
  if (earlier) {
    const { begunAt, limitUsd: _, spentUsd, ...before } = earlier.run;
    const other = differences(before, asked);
    if (other.length)
      throw new Error(
        `Another run was begun in ${out}. It differs in:\n${other.map((text) => `  ${text}`).join('\n')}\nTake a new folder.`,
      );
  } else if (existsSync(out) && readdirSync(out).length) {
    throw new Error(`There are other things in ${out}. Take a new folder.`);
  }
  mkdirSync(state, { recursive: true });
  const lock = lockOf(state);
  const run = { begunAt: new Date().toISOString(), spentUsd: 0, ...earlier?.run, ...asked, limitUsd };
  putJson(file('run.json'), run);
  const log = createLogger('convert', config.logLevel);
  const store = openStore(config, log.child('store'));
  const lost = () =>
    new Error(
      `The state of this run cannot be used, so nobody knows what is paid already. Its notes are safe: --notes ${out} begins a new run with them.`,
    );
  if (!store.onDisk) {
    lock.close();
    throw lost();
  }
  const transcriber = createTranscriber(config);
  const budget = new Budget(config.limits, { usdPerHour: config.runpod.usdPerHour });
  budget.resume(store.takeKept('costs'));
  const uploads = { get: (id) => (paths.has(id) ? { id, path: paths.get(id) } : null) };
  const manager = new JobManager({
    config,
    transcriber,
    llm: createLlmClient(config),
    uploads,
    store,
    budget,
    log: log.child('jobs'),
  });

  const rows = new Map(); // song -> its row, in the order of the list
  const each = mostUsd(config, { codegen: asked.writing.codegen, stored: stored !== null });
  const spentUsd = () => budget.used.month.usd;

  function save() {
    run.spentUsd = Math.round(1e6 * spentUsd()) / 1e6;
    const sorted = asked.songs.map(({ id }) => rows.get(id)).filter(Boolean);
    putJson(file('run.json'), run);
    putJson(file('rows.json'), sorted);
    put(file('report.txt'), `${report({ name: basename(out), run, rows: sorted })}\n`);
  }

  /** A song had its turn: its files, and its row. */
  function keep(id, job) {
    const folder = join(out, 'songs', id);
    mkdirSync(folder, { recursive: true });
    const { events, transcriberMeta, tempoBpm, result } = job;
    if (events) putJson(join(folder, 'notes.json'), { tempoBpm, events, transcriberMeta });
    if (events) put(join(folder, 'notes.mid'), midiOf(events, result?.tempoBpm ?? tempoBpm));
    if (result) put(join(folder, 'code.js'), `${result.code}\n`);
    rows.set(
      id,
      rowOf(
        id,
        job,
        readSteps(state, 0).filter((step) => step.job === job.id),
        config.runpod.usdPerHour,
      ),
    );
  }

  /** The last job of a song. */
  const jobOf = (id) => [...manager.jobs.values()].findLast((job) => job.source.uploadId === id);
  const failedByUs = (error) => OUR_FAULT.has(error?.code ?? error);

  const begin = ({ id, start, length, tempo, prompt }) =>
    manager.createJob({
      source: { uploadId: id, startSec: start, endSec: start + length },
      prompt,
      tempo,
      codegen: asked.writing.codegen,
      model: asked.listening.model,
      heard: stored?.notes(id),
    });

  let stopping = false;
  let stopped;
  const halt = new Promise((resolve) => {
    stopped = resolve;
  });
  /** Until this job has ended, and has given back the money that it held. */
  const over = (job) =>
    new Promise((resolve) => {
      const look = () => {
        if (!job.finishedAt) return;
        manager.off('update', look);
        setImmediate(resolve);
      };
      manager.on('update', look);
      look();
    });

  async function close({ early = false } = {}) {
    stopping = early;
    await manager.close();
    if (early) save(); // what the song has cost that is not over
    await transcriber.close?.();
    store.close();
    lock.close();
    stopped();
  }

  return {
    each,
    spentUsd,
    /** How many songs have had their turn. One that failed by our fault gets another. */
    done: (earlier?.rows ?? []).filter((row) => !failedByUs(row.error)).length,

    /**
     * All songs that had no turn yet, one after the other.
     * @param {(row: object, count: number) => void} [tell] after each of them
     * @returns {Promise<'through'|'limit'|'failing'|'disk'|'stopped'>} how it has ended
     */
    async go(tell = () => {}) {
      manager.resume(); // what was going on when the run was stopped goes on
      if (earlier?.rows.some(({ id }) => !jobOf(id))) {
        await close();
        throw lost();
      }
      const turns = asked.songs.map((song) => ({ song, job: jobOf(song.id) }));
      for (const { song, job } of turns) if (job?.finishedAt) keep(song.id, job);
      save();
      const todo = [
        ...turns.filter(({ job }) => job && !job.finishedAt),
        ...turns.filter(({ job }) => !job),
        // Last, so that a song that ends the program every time does not keep the others from their turn.
        ...turns.filter(({ job }) => job?.finishedAt && failedByUs(job.error)),
      ];
      const end = async (how) => {
        await close();
        return how;
      };
      for (const { song, job: before } of todo) {
        let job = before;
        if (!job || job.finishedAt) {
          if (manager.full(null, { usd: each, about: 'conversion' })) return end('limit');
          job = begin(song);
        }
        await Promise.race([over(job), halt]);
        if (stopping) return 'stopped';
        keep(song.id, job);
        save();
        tell(rows.get(song.id), rows.size);
        if (!store.works) return end('disk');
        if (manager.failing) return end('failing');
      }
      return end('through');
    },

    /** Ctrl-C: the song that is going on stays at the model, and the next beginning asks for it. */
    stop: () => close({ early: true }),
  };
}
