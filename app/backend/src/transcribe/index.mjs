// index.mjs — transcriber factory. Every adapter implements:
//   { name, async transcribe(wavBuffer, {onProgress, signal, model, onNumbers}) -> TranscriptionResult }
//
//   onNumbers(numbers)   what the run took and cost, as far as that is known by now
//                        (columns of `steps`, store.mjs). `usd` 0: it costs nothing.
//                        null: it costs something, and nobody can say how much.
//
// With an adapter whose GPU works on by itself (runpod) a restart need not pay
// twice. It also gets and offers:
//   onSubmitted(gpuJob)  the GPU has the audio, under this id
//   gpuJob               such an id from before the restart: ask for that job, no
//                        audio needed; throws `gpu_job_gone` when it is forgotten
//   cancel(gpuJob)       give a job up without waiting for it
//   close()              wait until every cancel is out
import { createLocalTranscriber } from './local.mjs';
import { createMockTranscriber } from './mock.mjs';
import { createRunpodTranscriber } from './runpod.mjs';

export function createTranscriber(config) {
  switch (config.transcriber) {
    case 'mock':
      return createMockTranscriber({ delayMs: config.mockDelayMs });
    case 'local':
      return createLocalTranscriber(config);
    case 'runpod':
      return createRunpodTranscriber(config);
    default:
      throw new Error(`unknown TRANSCRIBER "${config.transcriber}" (mock | local | runpod)`);
  }
}
