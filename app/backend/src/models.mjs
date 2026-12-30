// models.mjs — the models that can listen to a snippet. A new one is one new entry here, and
// TRANSCRIBER in app/backend/.env says which entry this server uses. Nothing else knows their names.
//
//   run(config)  makes the transcriber: { name, transcribe(wav, options) -> {events, tempoBpm, meta} }, see below
//   where(env)   only for a model on a GPU: its endpoint and checkpoints, out of the settings (config.runpod)
//   licence      as its source says it, looked up in December 2026. null: nobody has found one
//   can          what it hears: drums, which instruments, and how long a snippet may be at most
//   atOnce       how many snippets it takes at the same time (GPU_AT_ONCE changes that for a GPU)
//   usdPerHour   what its GPU costs (GPU_USD_PER_HOUR changes that). Not there: it costs nothing
//
// The options of transcribe():
//   signal, onProgress(message, progress), model (what the visitor has chosen, MODEL_CHOICES in protocol.mjs)
//   onNumbers(numbers)   what the run took and cost, as far as that is known by now
//                        (columns of `steps`, store.mjs). `usd` 0: it costs nothing.
//                        null: it costs something, and nobody can say how much.
//   onAway()             nobody answers there. It goes on asking, but others need not wait for that
//
// With a transcriber whose GPU works on by itself (gpu.mjs) a restart need not pay twice. It also gets and offers:
//   onSubmitted(gpuJob)  the GPU has the audio, under this id
//   gpuJob               such an id from before the restart: ask for that job, no
//                        audio needed; throws `gpu_job_gone` when it is forgotten
//   cancel(gpuJob)       give a job up without waiting for it
//   close()              wait until every cancel is out
import { createGpuTranscriber } from './transcribe/gpu.mjs';
import { createLocalTranscriber } from './transcribe/local.mjs';
import { createMockTranscriber } from './transcribe/mock.mjs';

/** The endpoint of our worker (app/gpu-worker) with its two checkpoints. */
const ourEndpoint = (env) => ({
  endpointId: env.RUNPOD_ENDPOINT_ID,
  // Which checkpoint the worker loads: a folder on the RunPod network volume. Without one it uses its own default.
  modelVersion: env.RUNPOD_MODEL_VERSION,
  // The released YourMT3+, for the model choice "base" and for what the classifier takes for classical or acoustic.
  baseModelVersion: env.RUNPOD_BASE_MODEL_VERSION ?? 'base-2024',
  // "auto" asks the worker's genre classifier (A10). 0 only for a worker image from before it.
  classifierEnabled: (env.RUNPOD_CLASSIFIER ?? '1') !== '0',
});

const EVERYTHING = { drums: true, instruments: 'General MIDI', longestSec: 10 };
// https://huggingface.co/mimbres/YourMT3 (the weights) and https://github.com/mimbres/YourMT3 (the code)
const YOURMT3 = 'weights Apache-2.0, code GPL-3.0; our fine-tuned weights are made from these and have no licence of their own yet';

export const MODELS = {
  runpod: {
    about: 'YourMT3+ on a GPU, fine-tuned on sounds of Strudel, next to the released one',
    run: createGpuTranscriber,
    where: ourEndpoint,
    licence: YOURMT3,
    can: EVERYTHING,
    atOnce: 2,
    usdPerHour: 0.75,
  },
  local: {
    about: 'the same on the processor of this machine: slow, and it needs the .venv of the repository',
    run: createLocalTranscriber,
    licence: YOURMT3,
    can: EVERYTHING,
    atOnce: 1,
  },
  mock: {
    about: 'hears the same two bars in everything, for development and tests',
    run: ({ mockDelayMs }) => createMockTranscriber({ delayMs: mockDelayMs }),
    licence: 'ours: it is no model',
    can: EVERYTHING,
    atOnce: 1,
  },
};

/** Where a server without a GPU model would look for one: the settings are there, whoever uses them. */
export const whereIs = (name, env) => (MODELS[name].where ?? ourEndpoint)(env);

export const createTranscriber = (config) => MODELS[config.transcriber].run(config);
