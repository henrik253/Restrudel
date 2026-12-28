// examples.mjs — the songs that the page offers, and their kept answers.
//
//   * An example is a song that the server has already. Its id is
//     `example:<id>`, and whoever looks up an upload finds it the same way
//     (get()). It is on the list that the page reads as well: config.examples.
//   * When its marked part is converted as it is, and that goes well, the answer
//     is kept: the notes and the code. From then on it opens at once, without the
//     GPU, the language model or a wait. Everything else (another part, guidance,
//     another model) is a conversion like any other.
//   * An answer belongs to one recording, one part and one way to convert: its
//     key. It goes when its song has another recording or part by now, or is off
//     the list. A mistake takes none away: while a file is missing or the list
//     cannot be read, an answer without a song stays.
//   * An answer from an older converter stays until `npm run examples`
//     (prepare.mjs) has asked for a new one.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { DEFAULT_CODEGEN } from './codegen/index.mjs';
import { DEFAULT_PEAK_DB } from './lib/audio.mjs';
import { ANSWER, DEFAULT_MODEL_CHOICE } from './protocol.mjs';
import { NO_STORE } from './store.mjs';

/** Raise it when the same settings write better code than before: `npm run examples` then renews every answer. */
const CONVERTER = 2;

/** What both pages ask for when nobody changes anything. Only this is kept, so there is one answer per example. */
export const USUAL = { codegen: DEFAULT_CODEGEN, model: DEFAULT_MODEL_CHOICE, peakDb: DEFAULT_PEAK_DB };

/** The page works with rounded seconds. */
const same = (a, b) => Math.abs(a - b) < 0.01;

/** What makes the same recording come out differently. */
const converterOf = ({ runpod, llm, m2s }) => JSON.stringify([
  CONVERTER, runpod.modelVersion ?? null, runpod.baseModelVersion, runpod.classifierEnabled, llm.model, llm.effort,
  m2s.notesPerBar, m2s.tabSize, m2s.guessInstrument,
]);

/** An entry of the list, or the reason why it cannot be used. */
function problemWith({ id, title, file, seconds, part }) {
  if (!/^[a-z0-9-]+$/.test(id ?? '')) return 'its id may have small letters, digits and hyphens only';
  if (!title) return 'it has no title';
  if (!file || basename(file) !== file) return 'its file has to be a name without a folder';
  if (!(seconds > 0)) return 'its length in seconds is missing';
  if (!Array.isArray(part) || !(part[0] >= 0 && part[1] > part[0] && part[1] <= seconds)) return 'its part is not within the recording';
  return null;
}

/** For a job manager on its own, without a list. */
export const NO_EXAMPLES = Object.freeze({
  kept: [], get: () => null, keyOf: () => null, answer: () => null, keep: () => {},
});

export class Examples {
  /** `example:<id>` -> the song, with what an upload has as well: {id, path, filename, durationSec} */
  #songs = new Map();
  /** key -> {key, converter, madeAt, tempoBpm, events, transcriberMeta, timings, result} */
  #answers = new Map();
  #store;
  #log;
  /** How many entries of the list cannot be used (the log says why); 1 when the list itself cannot be read. */
  leftOut = 0;

  constructor({ config, store = NO_STORE, log }) {
    this.#store = store;
    this.#log = log;
    this.converter = converterOf(config);
    // A stand-in's answer is not one for a server that has the real thing.
    const by = [config.transcriber, config.llm.provider === 'fake' ? 'fake' : 'llm'];
    let list = [];
    try {
      list = JSON.parse(readFileSync(config.examples.list, 'utf8'));
    } catch (e) {
      log?.warn(`no examples: ${e.message}`);
      this.leftOut = 1;
    }
    for (const entry of list) {
      const path = join(config.examples.dir, String(entry.file));
      const problem = problemWith(entry) ?? (existsSync(path) ? null : `there is no ${path}`);
      if (problem) {
        log?.warn(`the example "${entry.id}" is left out: ${problem}`);
        this.leftOut += 1;
        continue;
      }
      const { id, title, part, seconds } = entry;
      const content = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16);
      const about = [id, content, ...part].join(' ');
      this.#songs.set(`example:${id}`, {
        id: `example:${id}`,
        path,
        filename: `${title}.mp3`,
        durationSec: seconds,
        title,
        part,
        about,
        key: [about, ...Object.values(USUAL), ...by].join(' '),
      });
    }
  }

  /** The songs, in the order of the list. */
  get songs() {
    return [...this.#songs.values()];
  }

  /** How many are on the list, and how many of them open at once. For /healthz. */
  get count() {
    return { listed: this.#songs.size, ready: this.keys.filter((key) => this.#answers.has(key)).length };
  }

  /** The keys that an answer needs to be opened. */
  get keys() {
    return this.songs.map((song) => song.key);
  }

  /** The keys of all answers that stay. The sweep of the store deletes the others. */
  get kept() {
    return [...this.#answers.keys()];
  }

  /** The song of this id, or null: not an example, or its file is gone. */
  get(id) {
    const song = this.#songs.get(id);
    return song && existsSync(song.path) ? song : null;
  }

  /** After a start: the answers from before, for the songs that still are what they were. */
  resume() {
    for (const answer of this.#store.takeKept('answers')) {
      const song = this.#songs.get(`example:${answer.key.split(' ')[0]}`);
      // Without a song: is it off the list, or only left out? As long as anything
      // is left out, nobody knows, and a new answer would cost money.
      const stays = song ? answer.key.startsWith(`${song.about} `) : this.leftOut > 0;
      if (stays) this.#answers.set(answer.key, answer);
    }
  }

  /**
   * Which answer is it that this job wants, or would become? null: nobody keeps
   * it, because something is not as usual.
   * @param {object} job as in jobs.mjs
   */
  keyOf({ source, prompt, bpmHint, codegen, model, peakDb }) {
    const song = this.#songs.get(source?.uploadId);
    const usual = song
      && same(source.startSec, song.part[0]) && same(source.endSec, song.part[1])
      && !prompt.trim() && bpmHint === null
      && codegen === USUAL.codegen && model === USUAL.model && same(peakDb ?? USUAL.peakDb, USUAL.peakDb);
    return usual ? song.key : null;
  }

  /**
   * The kept answer, or null.
   * @param {string|null} key
   * @param {string} [which] one of ANSWER (protocol.mjs)
   */
  answer(key, which = ANSWER.KEPT) {
    const answer = this.#answers.get(key);
    if (!answer || which === ANSWER.NEW) return null;
    return which === ANSWER.CURRENT && answer.converter !== this.converter ? null : answer;
  }

  /** A conversion went well. When it was the usual one of an example, the next visitor has it at once. */
  keep(job) {
    // A rewrite is what one visitor wanted. And the recording can be another one
    // by now, when a restart came in between.
    if (job.revision !== 1 || !this.keys.includes(job.answerKey)) return;
    if (job.result.codegen !== job.codegen) {
      this.#log?.warn(`${job.source.uploadId} was converted, but the code is only half of what it should be: not kept`);
      return;
    }
    const { events, transcriberMeta, tempoBpm, timings, result } = job;
    const answer = {
      key: job.answerKey,
      converter: this.converter,
      madeAt: job.finishedAt,
      tempoBpm,
      events,
      transcriberMeta,
      timings: { ...timings },
      result: { ...result, events: undefined }, // they are there once already
    };
    this.#answers.set(answer.key, answer);
    this.#store.saveAnswer(answer);
    this.#log?.info(`${job.source.uploadId} opens at once from now on`);
  }
}
