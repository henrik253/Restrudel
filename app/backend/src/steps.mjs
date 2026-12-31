// steps.mjs — what is done for a job, as lists. jobs.mjs goes through them one after the other:
// it measures every step, writes down what came out, tells the page, and knows what happens when
// one fails.
//
//   name     in the numbers (npm run stats). `parts`: it has no row of its own there, its parts have
//   status   what the page shows (JobStatus), and `label`, the first words next to it
//   needed   not when the job has what comes out of it, which is so after a restart
//   waits    it needs a place at the model (queue.mjs)
//   limitMs  so long at most, and `late` is the error then. Whatever a step calls has shorter limits
//            of its own; this one is for the day when they do not work
//   mayFail  the job goes on without it
//   run      the work. What it gives back is written down with the job (saveJob in store.mjs)
import { HOLD } from './budget.mjs';
import { changeCode } from './codegen/edit.mjs';
import { generateCode } from './codegen/index.mjs';
import { cutToWav } from './lib/audio.mjs';
import { estimateBpm } from './lib/tempo.mjs';
import { CODEGEN, ERR } from './protocol.mjs';
import { fitGrid, gridOf } from './score/grid.mjs';

const MINUTE = 60_000;
const failed = (code, message) => Object.assign(new Error(message), { code });

/** Cut the selected part out of an uploaded track (A8). A snippet that the browser has cut is there already. */
const cut = {
  name: 'cut',
  status: 'cutting',
  label: 'cutting the selected snippet …',
  needed: (job, { clip }) => !job.events && !job.gpuJob && !clip,
  limitMs: 2 * MINUTE,
  late: ERR.INTERNAL,
  async run(job, work) {
    const { uploadId, startSec, endSec } = job.source ?? {};
    const upload = work.uploads?.get(uploadId);
    if (!upload) throw failed(ERR.UPLOAD_NOT_FOUND, 'that upload has expired — pick the file again');
    const t0 = Date.now();
    work.clip = await cutToWav(upload.path, startSec, endSec, {
      ffmpegBin: work.config.uploads.ffmpegBin,
      signal: work.signal,
      targetPeakDb: job.peakDb ?? undefined,
    });
    job.timings.cutMs = Date.now() - t0;
  },
};

const listen = {
  name: 'transcribe',
  status: 'transcribing',
  label: 'transcribing the snippet …',
  needed: (job) => !job.events,
  waits: true,
  limitMs: 15 * MINUTE,
  late: ERR.GPU_TIMEOUT,
  async run(job, { transcriber, clip, signal, onProgress, onNumbers, onAway, save }) {
    const t0 = Date.now();
    const heard = await transcriber.transcribe(clip, {
      signal,
      model: job.model,
      onProgress: (message, progress) => onProgress(message, { progress }),
      gpuJob: job.gpuJob,
      onSubmitted: (gpuJob) => {
        job.gpuJob = gpuJob;
        save();
      },
      onNumbers,
      onAway,
    });
    job.timings.transcribeMs = Date.now() - t0;
    job.events = heard.events;
    if (!job.tempoFixed) job.tempoBpm = heard.tempoBpm ?? estimateBpm(heard.events ?? []) ?? job.bpmHint ?? 120;
    job.transcriberMeta = heard.meta;
    job.gpuJob = null;
    const { events, transcriberMeta, timings } = job;
    return { notes: { events, transcriberMeta, timings }, clip: null };
  },
};

/** Not a failure of the model: it ran and heard nothing. The message is a sentence for pages that do not know the code. */
const heardSomething = {
  name: 'heard',
  parts: true,
  run(job) {
    if (!job.events?.length) throw failed(ERR.NOTHING_HEARD, 'nothing transcribable in this selection — try a clearer or longer snippet');
  },
};

/** The notes on the grid of the code, for the page to draw while the code is written. */
const sketch = {
  name: 'sketch',
  parts: true,
  mayFail: true,
  run(job, { tellNotes }) {
    job.grid = fitGrid(job.events, { said: job.tempoBpm, fixed: job.tempoFixed === true });
    tellNotes();
  },
};

/** What a result says of the way its code was written from the notes. A change in words does not change that. */
const writingOf = ({ codegen: mode, rawCode, tempoBpm, offsetSec, stepsPerBar, describeText, meta } = {}) => (
  { mode, rawCode, tempoBpm, offsetSec, stepsPerBar, describeText, meta });

/** `code` as the page gets it, with everything that belongs to it. */
function resultOf(job, g) {
  const { adapter, modelVersion = null, classifier } = job.transcriberMeta ?? {};
  return {
    revision: job.revision,
    code: g.code,
    // The code from before the clean-up (absent for the pure-LLM path) — debug analytics.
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
    transcriber: {
      ...(job.transcriberMeta ? { adapter, modelVersion } : {}),
      modelChoice: job.model,
      // The genre router's verdict (auto mode only) — Details shows it.
      ...(classifier ? { classifier } : {}),
    },
    timings: { ...job.timings },
  };
}

/** The last step of every list: what it makes is the result. */
const writes = (step, make) => ({
  name: 'write',
  parts: true,
  status: 'generating',
  limitMs: 8 * MINUTE,
  ...step,
  async run(job, work) {
    const t0 = Date.now();
    const made = await make(job, work);
    job.timings.generateMs = Date.now() - t0;
    if (made.skipped) work.log?.info(`job ${job.id}: polish skipped: ${made.skipped}`);
    job.result = resultOf(job, made);
  },
});

const write = writes({ label: 'writing Strudel code …', late: ERR.CODEGEN_FAILED }, (job, work) => generateCode({
  ...work, events: job.events, tempoBpm: job.tempoBpm, tempoFixed: job.tempoFixed === true, mode: job.codegen, userPrompt: job.prompt,
}));

const change = writes({ label: 'changing the code …', late: ERR.LLM_FAILED }, async (job, work) => ({
  ...writingOf(job.result ?? undefined),
  ...await changeCode({
    ...work,
    events: job.events,
    // The notes stand where the code has them, also when it came from an older converter.
    grid: job.result ? gridOf(job.result) : fitGrid(job.events, { said: job.tempoBpm, fixed: job.tempoFixed }),
    ...job.edit,
  }),
}));

/**
 * The three kinds of work: their steps, and what one can cost, in US dollars, before any of it is known. The name
 * is that of its row in the numbers: how long the visitor has waited.
 */
export const WORK = {
  conversion: { steps: [cut, listen, heardSomething, sketch, write], mayCost: () => HOLD.conversion },
  // Without the language model it is our own work.
  rewrite: { steps: [write], mayCost: ({ codegen }) => (codegen === CODEGEN.M2S ? 0 : HOLD.rewrite) },
  change: { steps: [change], mayCost: ({ edit }) => HOLD.change(edit.code) },
};

/** Which of them this revision of a job is. */
export const kindOf = ({ revision, edit }) => (revision === 1 ? 'conversion' : edit ? 'change' : 'rewrite');
