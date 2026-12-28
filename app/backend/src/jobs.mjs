// jobs.mjs — the job orchestrator. Jobs survive socket drops: sockets subscribe
// and unsubscribe, the pipeline runs regardless. With a store (store.mjs) they
// survive the server as well: resume() goes on with what was running. The live
// job is the object in memory; the disk gets a copy whenever it moves on.
// Transcription runs through a concurrency-1 queue because the local adapter is
// CPU-heavy; queued jobs honestly report `queued`.
//
// Lifecycle: queued -> transcribing -> generating -> done | error.
// regenerate() re-runs ONLY the LLM stage against the cached events (never
// re-transcribes) and bumps `revision`. With the visitor's own code it changes
// that instead (codegen/edit.mjs).
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Budget, HOLD } from './budget.mjs';
import { changeCode } from './codegen/edit.mjs';
import { generateCode, normalizeMode } from './codegen/index.mjs';
import { NO_EXAMPLES } from './examples.mjs';
import { cutToWav } from './lib/audio.mjs';
import { measurer } from './lib/measure.mjs';
import { SERVER_STOPS } from './lib/stop.mjs';
import { estimateBpm } from './lib/tempo.mjs';
import { measuredLlm } from './llm/client.mjs';
import { CODEGEN, DEFAULT_MODEL_CHOICE, ERR, MODEL_CHOICES } from './protocol.mjs';
import { fitGrid, gridOf } from './score/grid.mjs';
import { NO_STORE } from './store.mjs';

const normalizeModel = (m) => (MODEL_CHOICES.includes(m) ? m : DEFAULT_MODEL_CHOICE);

const TERMINAL = new Set(['done', 'error']);

/** What a result says of the way its code was written from the notes. A change in words does not change that. */
const writingOf = ({ codegen: mode, rawCode, tempoBpm, offsetSec, stepsPerBar, describeText, meta } = {}) => (
  { mode, rawCode, tempoBpm, offsetSec, stepsPerBar, describeText, meta });

/** Where the tempo of a result came from, for the next version of it. A result from before December 2026 does not say. */
const tempoOf = ({ tempoBpm, meta }) => ({ tempoBpm: meta?.tempo?.said ?? tempoBpm, tempoFixed: meta?.tempo?.fixed ?? false });

/** A job that was running every time the server died may well be the reason. */
const MAX_CRASHES = 2;

/** When a job ends with one of these, nothing was wrong with what the visitor wanted: something of ours did not work. */
export const OUR_FAULT = new Set([
  ERR.TRANSCRIBER_FAILED, ERR.TRANSCRIBER_UNAVAILABLE, ERR.GPU_TIMEOUT, ERR.GPU_FAILED, ERR.LLM_FAILED,
  ERR.CODEGEN_FAILED, ERR.CODEGEN_UNAVAILABLE, ERR.UPLOAD_NOT_FOUND, ERR.INTERRUPTED, ERR.INTERNAL,
]);

/** One revision of a job, as the budget knows it. */
const nameOf = ({ id, revision }) => `${id}/${revision}`;

/** What this revision of a job can cost, in US dollars, before any of it is known. */
function mayCost({ revision, codegen, edit }) {
  if (edit) return HOLD.change(edit.code);
  if (revision === 1) return HOLD.conversion;
  return codegen === CODEGEN.M2S ? 0 : HOLD.rewrite; // without the language model it is our own work
}

export class JobManager extends EventEmitter {
  /** Resolves when the transcription before is over. */
  #queue = Promise.resolve();
  /** Everything that is being worked on, so that close() can wait for it. */
  #atWork = new Set();
  /** Of the last conversions that ended: was it our fault that nothing came of them? */
  #lastFailed = [];

  constructor({
    config, transcriber, llm, uploads, examples = NO_EXAMPLES, store = NO_STORE, budget = new Budget({ enabled: false }), log,
  }) {
    super();
    this.config = config;
    this.transcriber = transcriber;
    this.llm = llm;
    this.uploads = uploads;
    this.examples = examples;
    this.store = store;
    this.budget = budget;
    this.log = log;
    this.jobs = new Map();
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref?.();
  }

  get activeCount() {
    return [...this.jobs.values()].filter((j) => !TERMINAL.has(j.status)).length;
  }

  /** The last three conversions came to nothing, and each time it was our fault. For /healthz. */
  get failing() {
    return this.#lastFailed.length === 3 && this.#lastFailed.every(Boolean);
  }

  get(jobId) {
    return this.jobs.get(jobId);
  }

  /**
   * What a conversion can cost, and what it is, for full().
   * @param {object} [request] as for createJob(); needed only when it can be an example
   */
  costOfConversion(request = {}) {
    const isExample = this.examples.keyOf(this.#wishes(request)) !== null;
    return { usd: mayCost({ revision: 1 }), about: isExample ? 'example' : 'conversion' };
  }

  /** The same for a rewrite. @param {object} request as for regenerate() */
  costOfRewrite(jobId, { codegen = this.jobs.get(jobId)?.codegen, code }) {
    const edit = code === undefined ? null : { code };
    return { usd: mayCost({ revision: 2, codegen: normalizeMode(codegen), edit }), about: 'code' };
  }

  /**
   * Is there room, and money, for one more job of this visitor? Asking changes
   * nothing. Who gets null has to start the job at once: that holds the money.
   * @param {string|null} visitor null: a program of our own
   * @param {{usd: number, about: string}} cost from costOfConversion() or costOfRewrite()
   * @returns {null | {code: string, message: string, retryAfterSec?: number}} the refusal
   */
  full(visitor, { usd, about }) {
    const { enabled, runningJobs, runningJobsPerVisitor } = this.config.limits;
    if (!enabled) return null;
    const running = [...this.jobs.values()].filter((j) => !TERMINAL.has(j.status));
    if (running.length >= runningJobs) {
      return { code: 'server_busy', message: 'Many conversions are running right now. Try again in a minute.' };
    }
    if (visitor !== null && running.filter((j) => j.visitor === visitor).length >= runningJobsPerVisitor) {
      return { code: 'job_busy', message: `only ${runningJobsPerVisitor} conversions at a time` };
    }
    return this.budget.refusal(visitor, usd, about);
  }

  /** What a request asks for, with the defaults in it. */
  #wishes({ source, prompt, bpmHint, snippet, codegen, model, peakDb }) {
    return {
      source: source ?? null,
      prompt: prompt ?? '',
      codegen: normalizeMode(codegen ?? this.config.defaultCodegen),
      // Debug/beta: which transcription checkpoint to use. 'auto' is reserved
      // for the genre classifier (roadmap A9) and currently means the default.
      model: normalizeModel(model),
      // Debug/beta: target peak (dBFS) for the snippet normalization; the
      // cut clamps it to a safe range, null means the default (−1 dBFS).
      peakDb: Number.isFinite(peakDb) ? peakDb : null,
      bpmHint: bpmHint ?? null,
      snippet: snippet ?? null,
    };
  }

  /**
   * The answer to this request that is there already, because it is the marked
   * part of an example (examples.mjs). It costs nothing and takes no place.
   * @param {object} request as for createJob()
   * @param {string} [which] one of ANSWER (protocol.mjs)
   */
  keptAnswer(request, which) {
    return this.examples.answer(this.examples.keyOf(this.#wishes(request)), which);
  }

  /**
   * Either `wavBuffer` (already-cut 16 kHz mono WAV) or `source`
   * ({uploadId, startSec, endSec}) — with a source, the snippet is cut here
   * (A8), so re-selecting the same track costs no upload. With an `answer`
   * (keptAnswer()) nothing is left to do: the job is done at once.
   */
  createJob({ wavBuffer, visitor, answer = null, ...request }) {
    const wishes = this.#wishes(request);
    const job = {
      id: randomUUID(),
      visitor: visitor ?? null, // whose running jobs this one counts to, see full()
      revision: 1,
      status: 'queued',
      message: null,
      startedAt: Date.now(),
      finishedAt: null,
      ...wishes,
      edit: null, // {code, wish, marked}: this revision changes the visitor's code, see regenerate()
      // The answer that this conversion becomes, when it is an example's. Fixed
      // now: after a restart there may be another recording under the same name.
      answerKey: this.examples.keyOf(wishes),
      events: null,
      transcriberMeta: null,
      tempoBpm: null, // as somebody has said it: the notes know it better (score/grid.mjs) …
      tempoFixed: false, // … but not better than the visitor
      timings: {},
      result: null, // the last good one: a rewrite that fails does not take it away
      error: null,
      gpuJob: null, // the GPU's own id, while it is transcribing
      crashes: 0, // how often the server died during this revision
      parked: false, // the server was stopped, which is no crash
      abort: new AbortController(),
    };
    this.jobs.set(job.id, job);
    if (answer) {
      this.#open(job, answer);
      return job;
    }
    this.store.saveJob(job, { clip: wavBuffer });
    this.#start(job, () => this.#run(job, wavBuffer));
    return job;
  }

  /** An example that is converted already: over before it began, and from here on a job like any other. */
  #open(job, { events, transcriberMeta, tempoBpm, timings, result, madeAt }) {
    Object.assign(job, { status: 'done', events, transcriberMeta, tempoBpm });
    job.timings = { ...timings }; // a rewrite notes its own time in it
    job.result = { ...result, events, madeAt };
    this.#finish(job, { notes: { events, transcriberMeta, timings }, result: job.result }, 'example');
    this.#makeRoom();
  }

  /** An opened example takes some room for its hour. When there are too many, the oldest go that nobody has worked on. */
  #makeRoom() {
    const opened = [...this.jobs.values()].filter((job) => job.revision === 1 && job.result?.madeAt);
    for (const { id } of opened.slice(0, Math.max(0, opened.length - this.config.limits.openedExamples))) {
      this.jobs.delete(id);
      this.store.deleteJob(id);
    }
  }

  /**
   * Work on a job from the next tick on, so that the caller can subscribe before
   * `queued` fires. Its money is held from now on, until nothing works on it any
   * more: of a job that was cancelled, the snippet can still be on its way.
   */
  #start(job, work) {
    const name = nameOf(job);
    this.budget.hold(name, job.visitor, mayCost(job));
    const atWork = new Promise((resolve) => { setImmediate(resolve); })
      .then(work)
      .catch((e) => this.#fail(job, e))
      .finally(() => {
        this.budget.release(name);
        this.#atWork.delete(atWork);
      });
    this.#atWork.add(atWork);
  }

  /**
   * After a restart: what was finished is there again for the rest of its hour,
   * and what was running goes on where it was. Such a job counts for no visitor
   * any more, neither here nor in the limits.
   */
  resume() {
    const now = Date.now();
    const unfinished = [];
    for (const kept of this.store.takeKept('jobs')) {
      if (now - (kept.finishedAt ?? kept.startedAt) > this.config.jobTtlMs) continue; // the sweep below deletes it
      const job = { ...kept, parked: false, visitor: null, message: null, abort: new AbortController() };
      this.jobs.set(job.id, job);
      if (TERMINAL.has(job.status)) continue;
      if (!kept.parked) job.crashes += 1;
      unfinished.push(job);
    }
    // First those the GPU has: their results may be ready, and do not wait for ever.
    for (const job of [...unfinished.filter((j) => j.gpuJob), ...unfinished.filter((j) => !j.gpuJob)]) {
      // Not even started when the count cannot be written: a job that kills the
      // server would do it for ever, and every round can cost GPU time.
      if (job.crashes < MAX_CRASHES && this.store.saveJob(job)) {
        this.#start(job, () => this.#run(job));
        continue;
      }
      if (job.gpuJob) this.transcriber.cancel?.(job.gpuJob);
      this.#fail(job, Object.assign(
        new Error('The server broke off while it was working on this. Try it again.'),
        { code: ERR.INTERRUPTED },
      ));
    }
    if (this.jobs.size) this.log?.info(`back after a restart: ${this.jobs.size} conversions, ${this.activeCount} of them go on`);
    this.sweep();
  }

  /**
   * Once more, without the GPU. Without `code` it is written from the notes again.
   * With `code` that changes, as `prompt` says it, and the notes, the tempo and the
   * guidance of the first version stay what they are for the next time.
   */
  regenerate(jobId, { prompt, bpmOverride, codegen, code, marked, visitor } = {}) {
    const job = this.jobs.get(jobId);
    if (!job) throw Object.assign(new Error('job not found (it may have expired)'), { code: 'job_not_found' });
    if (!TERMINAL.has(job.status)) throw Object.assign(new Error('job is still running'), { code: 'job_busy' });
    if (!job.events?.length) {
      throw Object.assign(new Error('no cached transcription for this job — convert again'), { code: 'job_not_found' });
    }
    job.revision += 1;
    job.edit = code === undefined ? null : { code, wish: prompt, marked: marked ? { from: marked.from, to: marked.to } : null };
    if (!job.edit) {
      if (prompt !== undefined) job.prompt = prompt;
      // Switching codegen mode re-runs only this stage against cached events —
      // comparing the three paths costs no GPU time.
      if (codegen !== undefined) job.codegen = normalizeMode(codegen);
      if (Number.isFinite(bpmOverride) && bpmOverride >= 40 && bpmOverride <= 260) {
        Object.assign(job, { tempoBpm: Math.round(10 * bpmOverride) / 10, tempoFixed: true });
      }
    }
    job.error = null;
    job.startedAt = Date.now();
    job.finishedAt = null;
    job.crashes = 0;
    job.visitor = visitor ?? null;
    // Running again from here on: a second regenerate has to wait, and cancel works.
    job.status = 'generating';
    job.message = null;
    job.abort = new AbortController();
    this.store.saveJob(job);
    this.#start(job, () => this.#generate(job));
    return job;
  }

  cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job || TERMINAL.has(job.status)) return;
    job.abort.abort();
    this.#fail(job, Object.assign(new Error('cancelled'), { code: 'cancelled' }));
  }

  /** From the audio to the code. After a restart: from where the job was. */
  async #run(job, wavBuffer) {
    if (!job.events) {
      try {
        await this.#transcribe(job, wavBuffer);
      } catch (e) {
        if (e?.code !== 'gpu_job_gone') throw e;
        // The GPU has forgotten the job from before the restart. Once more, then,
        // from the audio: without an id to ask for it cannot happen twice.
        this.log?.warn(`job ${job.id} is transcribed again: ${e.message}`);
        job.gpuJob = null;
        await this.#transcribe(job, wavBuffer);
      }
    }
    if (TERMINAL.has(job.status)) return; // cancelled while queued/transcribing
    if (!job.events?.length) {
      throw Object.assign(
        new Error('nothing transcribable in this selection — try a clearer or longer snippet'),
        // Not a failure of the transcriber: it ran and heard nothing. The
        // message stays a full sentence, so a page that predates the code
        // still has something to show.
        { code: ERR.NOTHING_HEARD },
      );
    }
    await this.#generate(job);
  }

  async #transcribe(job, wavBuffer) {
    const measure = this.#measure(job);
    if (!job.gpuJob) { // otherwise the GPU has the audio already
      wavBuffer ??= this.store.clipOf(job.id) ?? await measure('cut', () => this.#cutSnippet(job));
    }
    this.#update(job, 'queued', 'waiting for a free slot …');
    await this.#enqueue(measure, async () => {
      if (job.abort.signal.aborted) return;
      this.#update(job, 'transcribing', 'transcribing the snippet …');
      const t0 = Date.now();
      const res = await measure('transcribe', (row) => this.transcriber.transcribe(wavBuffer, {
        signal: job.abort.signal,
        model: job.model,
        onProgress: (message, progress) => this.#update(job, 'transcribing', message, { progress }),
        gpuJob: job.gpuJob,
        onSubmitted: (gpuJob) => {
          job.gpuJob = gpuJob;
          this.store.saveJob(job);
        },
        onNumbers: (numbers) => Object.assign(row, numbers),
      }));
      job.timings.transcribeMs = Date.now() - t0;
      job.events = res.events;
      job.tempoBpm =
        res.tempoBpm ?? estimateBpm(res.events ?? []) ?? job.bpmHint ?? 120;
      job.transcriberMeta = res.meta;
      job.gpuJob = null;
      const { events, transcriberMeta, timings } = job;
      this.store.saveJob(job, { notes: { events, transcriberMeta, timings }, clip: null });
    });
  }

  async #generate(job) {
    this.#update(job, 'generating', job.edit ? 'changing the code …' : 'writing Strudel code …');
    const t0 = Date.now();
    const measure = this.#measure(job);
    const work = {
      events: job.events,
      config: this.config,
      llm: measuredLlm(this.llm, measure),
      signal: job.abort.signal,
      onProgress: (message, extra) => this.#update(job, 'generating', message, extra),
      measure,
    };
    const { tempoBpm, tempoFixed } = job;
    const g = job.edit
      ? {
          ...writingOf(job.result ?? undefined),
          ...await changeCode({
            ...work,
            // The notes stand where the code has them, also when it came from an older converter.
            grid: job.result ? gridOf(job.result) : fitGrid(job.events, { said: tempoBpm, fixed: tempoFixed }),
            ...job.edit,
          }),
        }
      : await generateCode({ ...work, tempoBpm, tempoFixed: tempoFixed === true, mode: job.codegen, userPrompt: job.prompt });
    job.timings.generateMs = Date.now() - t0;
    job.result = {
      revision: job.revision,
      code: g.code,
      // Pre-polish tool output (absent for the pure-LLM path) — debug analytics.
      rawCode: g.rawCode,
      // What actually ran — may differ from job.codegen when polish fell back.
      codegen: g.mode,
      tempoBpm: g.tempoBpm ?? job.tempoBpm,
      // In which second of the snippet the code begins (before 0: it was cut between two beats), and how many
      // steps its bars have. Without them: at 0, and 16.
      offsetSec: g.offsetSec,
      stepsPerBar: g.stepsPerBar,
      events: job.events,
      describeText: g.describeText,
      attempts: g.attempts,
      llm: g.llm,
      meta: g.meta,
      // {wish}: how the code before became this one. Not there when it was written from the notes.
      change: g.change,
      transcriber: job.transcriberMeta
        ? {
            adapter: job.transcriberMeta.adapter,
            modelVersion: job.transcriberMeta.modelVersion ?? null,
            modelChoice: job.model,
            // The genre router's verdict (auto mode only) — Details shows it.
            ...(job.transcriberMeta.classifier ? { classifier: job.transcriberMeta.classifier } : {}),
          }
        : { modelChoice: job.model },
      timings: { ...job.timings },
    };
    job.status = 'done';
    job.message = null;
    this.#finish(job, { result: job.result });
    this.log?.info(job.edit
      ? `job ${job.id} r${job.revision} changed as the visitor wished (${job.timings.generateMs} ms, ${g.attempts} attempts)`
      : `job ${job.id} r${job.revision} done via ${g.mode} (${job.timings.generateMs} ms)`
        + (g.skipped ? ` — polish skipped: ${g.skipped}` : ''));
    this.examples.keep(job);
  }

  /** Cut the selected interval out of an uploaded track (A8). */
  async #cutSnippet(job) {
    const { uploadId, startSec, endSec } = job.source ?? {};
    const upload = this.uploads?.get(uploadId);
    if (!upload) {
      throw Object.assign(
        new Error('that upload has expired — pick the file again'),
        { code: 'upload_not_found' },
      );
    }
    this.#update(job, 'cutting', 'cutting the selected snippet …');
    const t0 = Date.now();
    const wav = await cutToWav(upload.path, startSec, endSec, {
      ffmpegBin: this.config.uploads.ffmpegBin,
      signal: job.abort.signal,
      targetPeakDb: job.peakDb ?? undefined,
    });
    job.timings.cutMs = Date.now() - t0;
    return wav;
  }

  #update(job, status, message, extra = {}) {
    if (TERMINAL.has(job.status)) return; // never resurrect a cancelled/failed job
    const movedOn = job.status !== status;
    job.status = status;
    job.message = message ?? null;
    if (movedOn) this.store.saveJob(job); // a progress message is not worth a write
    this.emit('update', job, { message, ...extra });
  }

  #fail(job, e) {
    // When the server stops, the job is not over: it waits on the disk.
    if (TERMINAL.has(job.status) || job.abort.signal.reason === SERVER_STOPS) return;
    job.status = 'error';
    job.error = { code: e?.code ?? 'internal', message: String(e?.message ?? e) };
    job.gpuJob = null;
    // The last good code stays, so the next rewrite starts from its tempo.
    if (job.result) Object.assign(job, tempoOf(job.result));
    this.#finish(job, { clip: null });
    if (job.error.code !== 'cancelled') this.log?.warn(`job ${job.id} failed [${job.error.code}]: ${job.error.message}`);
  }

  /** Over, well or not: write it down, with one row for the time the visitor has waited. */
  #finish(job, parts, step = job.revision === 1 ? 'conversion' : job.edit ? 'change' : 'rewrite') {
    job.finishedAt = Date.now();
    if (step === 'conversion' && job.error?.code !== ERR.CANCELLED) {
      this.#lastFailed = [...this.#lastFailed, OUR_FAULT.has(job.error?.code)].slice(-3);
    }
    this.store.saveJob(job, parts);
    this.store.addStep({
      job: job.id,
      revision: job.revision,
      step,
      startedAt: job.startedAt,
      ms: job.finishedAt - job.startedAt,
      error: job.error?.code,
    });
    this.emit('update', job, {});
  }

  /** The stopwatch for the steps of a job (lib/measure.mjs). What a step has cost goes to the budget. */
  #measure(job) {
    const { id, revision, visitor, abort } = job;
    const name = nameOf(job);
    return measurer((row) => {
      // Whatever the broken-off work threw: the reason is that it was to stop.
      if (row.error && abort.signal.aborted) row.error = abort.signal.reason === SERVER_STOPS ? SERVER_STOPS.code : ERR.CANCELLED;
      this.budget.spend(name, visitor, row);
      this.store.addStep({ job: id, revision, ...row });
    });
  }

  /** One transcription after the other. */
  async #enqueue(measure, work) {
    const before = this.#queue;
    let next;
    this.#queue = new Promise((resolve) => { next = resolve; });
    try {
      await measure('queue', () => before);
      await work();
    } finally {
      next();
    }
  }

  /** At the start and once a minute: conversions go after their hour, numbers after their time. */
  sweep() {
    const now = Date.now();
    for (const [id, job] of this.jobs) {
      if (job.finishedAt && now - job.finishedAt > this.config.jobTtlMs) this.jobs.delete(id);
    }
    this.budget.sweep();
    this.store.sweep({
      jobs: [...this.jobs.keys()],
      answers: this.examples.kept,
      stepsBefore: now - this.config.numbersTtlMs,
    });
  }

  /**
   * The server stops. A job that is safe on the disk goes on after the start, and
   * the GPU works on in the meantime; any other job is given up. Waits for the
   * work to end, because a GPU that has just been sent a snippet still has to
   * tell us its id.
   */
  async close({ patienceMs = 10_000 } = {}) {
    clearInterval(this.sweeper);
    for (const job of this.jobs.values()) {
      if (TERMINAL.has(job.status)) continue;
      job.parked = true;
      job.abort.abort(this.store.saveJob(job) ? SERVER_STOPS : undefined);
    }
    await Promise.race([Promise.all(this.#atWork), delay(patienceMs, undefined, { ref: false })]);
  }
}
