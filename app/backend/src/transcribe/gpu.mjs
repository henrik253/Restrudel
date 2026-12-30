// gpu.mjs — the way to every model on a GPU at RunPod Serverless (roadmap A1c). Which endpoint
// and which checkpoints say config.runpod, and that comes from the model's entry in models.mjs.
//
// Contract of the worker there (docs/application_architecture.md, app/gpu-worker/README.md):
//   run input:  { audio_b64: "<16 kHz mono WAV>", model_version: "v2mix_s42-20260722" }
//   run output: { events: [{onset_s, offset_s, pitch, velocity, program, is_drum}],
//                 tempo_bpm, beats_s, downbeats_s, model_version, timings }
//
// Async /run + /status polling rather than /runsync: a cold start (image pull +
// model load) can outlive the synchronous window, and polling lets us narrate
// progress and cancel a job nobody is waiting for.
import { setTimeout as delay } from 'node:timers/promises';

import { sanitizeEvents } from '../events.mjs';
import { createLogger } from '../lib/log.mjs';
import { SERVER_STOPS } from '../lib/stop.mjs';
import { ERR } from '../protocol.mjs';

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT']);

/** Worker event shape -> the canonical NoteEvent schema. */
export function normalizeWorkerEvents(workerEvents) {
  const events = (workerEvents ?? []).map((e) => ({
    onset: e.onset_s,
    duration: Number.isFinite(e.offset_s) ? e.offset_s - e.onset_s : undefined,
    pitch: e.pitch,
    velocity: e.velocity,
    channel: e.is_drum ? 'drums' : 'pitched',
    // 128 is the worker's drum marker, not a GM program — drop it there.
    program: e.is_drum ? undefined : e.program,
  }));
  return sanitizeEvents(events);
}

const abortError = () => Object.assign(new Error('cancelled'), { code: ERR.CANCELLED });
const unavailable = (m) => Object.assign(new Error(m), { code: ERR.TRANSCRIBER_UNAVAILABLE });
/** The GPU is reachable but took too long (ours or RunPod's own clock). */
const gpuTimeout = (m) => Object.assign(new Error(m), { code: ERR.GPU_TIMEOUT });
/**
 * The GPU answered, and the answer is a failure. `transient: true` marks the
 * ones that may get better on their own, see `isTransient`.
 */
const gpuFailed = (m, transient = false) =>
  Object.assign(new Error(m), { code: ERR.GPU_FAILED, transient });
/** Never reaches a visitor: jobs.mjs sends the audio again. */
const gone = (m) => Object.assign(new Error(m), { code: 'gpu_job_gone' });

/**
 * Which HTTP answers may get better if we simply ask again: too many requests,
 * and anything the server side blames on itself. A 4xx is our own mistake (a
 * malformed request, an unknown job id) and stays a mistake, however often it
 * is repeated.
 */
const retriableStatus = (status) => status === 429 || (status >= 500 && status <= 599);

/**
 * A fault we may sit out: a dropped socket, a request that ran into its own
 * timeout, a 429, a 5xx. Everything else — a wrong key, a cancelled job, a
 * request RunPod refuses to understand — must fail now, and with the code that
 * says what happened, instead of being asked again for five minutes and then
 * reported as "too slow".
 */
const isTransient = (e) => e?.transient === true;

/** Worker classifier block (snake_case) -> the wire shape (camelCase). */
export function normalizeClassifier(c) {
  if (!c || typeof c !== 'object') return null;
  return {
    route: c.route === 'base' ? 'base' : 'finetuned',
    ...(c.predicted_class ? { predictedClass: c.predicted_class } : {}),
    ...(c.probs && typeof c.probs === 'object' ? { probs: c.probs } : {}),
    ...(Number.isFinite(c.p_base) ? { pBase: c.p_base } : {}),
    ...(Number.isFinite(c.tau) ? { tau: c.tau } : {}),
    ...(Number.isFinite(c.crops) ? { crops: c.crops } : {}),
    ...(c.error ? { error: String(c.error) } : {}),
  };
}

/** A worker image from before the router takes 'auto' for the name of a checkpoint, and finds none. */
const routerMissing = (output) => /\bmodel_version ['"]auto['"] not found/.test(output?.error ?? '');

/**
 * What RunPod and our worker say about a run that has ended, well or not. The
 * cost is an estimate: RunPod bills a worker from its start on, and most of the
 * delay is that start. Not in it are the seconds a worker waits for more work,
 * and a delay can also be a queue, which costs nothing.
 */
function numbersOf({ delayTime, executionTime, output }, usdPerHour) {
  const timings = Object.entries(output?.timings ?? {}).filter(([, value]) => Number.isFinite(value));
  return {
    model: output?.model_version,
    gpuDelayMs: delayTime,
    gpuExecutionMs: executionTime,
    worker: timings.length ? Object.fromEntries(timings) : null,
    usd: Number.isFinite(delayTime + executionTime)
      ? ((delayTime + executionTime) / 3_600_000) * usdPerHour
      : null,
  };
}

export function createGpuTranscriber(config) {
  const {
    apiKey,
    endpointId,
    modelVersion,
    baseModelVersion,
    classifierEnabled = true,
    baseUrl = 'https://api.runpod.ai/v2',
    pollIntervalMs = 1500,
    maxWaitMs = 5 * 60_000,
    // One status request may hang for this long; it is also the longest pause
    // between two tries. A hung request used to block the single transcription
    // slot for every visitor until the socket gave up on its own.
    requestTimeoutMs = 10_000,
    // The submit carries the clip itself (up to ~930 KB of base64), so it gets
    // its own, far longer limit: a slow uplink is not a hung request.
    submitTimeoutMs = 60_000,
    usdPerHour,
    fetchImpl = globalThis.fetch,
  } = config.runpod ?? {};

  const log = createLogger('runpod', config.logLevel);
  const endpoint = `${String(baseUrl).replace(/\/$/, '')}/${endpointId}`;

  async function call(path, { method = 'GET', body, signal, timeoutMs = requestTimeoutMs } = {}) {
    // Two clocks: the caller's cancel and our own per-request limit. Without the
    // second one a half-open connection keeps the whole job waiting.
    const ownTimeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, ownTimeout]) : ownTimeout;
    let res;
    try {
      res = await fetchImpl(`${endpoint}${path}`, {
        method,
        signal: combined,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      if (signal?.aborted) throw abortError();
      // AbortError/TimeoutError from our own clock, or a plain network fault.
      // Both are worth a second try: the GPU job itself is untouched.
      throw gpuFailed(`RunPod ${path} did not answer (${e?.name ?? 'error'}: ${e?.message ?? e})`, true);
    }
    let text;
    try {
      text = await res.text();
    } catch (e) {
      if (signal?.aborted) throw abortError();
      // The answer started and then broke off — also a fault of the network.
      throw gpuFailed(`RunPod ${path} broke off mid-answer (${e?.name ?? 'error'})`, true);
    }
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      // A proxy's error page comes with the proxy's status, so that status
      // decides whether asking again can help.
      throw gpuFailed(`RunPod ${path} returned non-JSON (${res.status}): ${text.slice(0, 200)}`,
        retriableStatus(res.status));
    }
    if (!res.ok) {
      const detail = json.error ?? json.message ?? text.slice(0, 200);
      // Auth/404 are configuration problems, not transient worker failures —
      // surfacing them as `transcriber_unavailable` keeps the UI message honest.
      if ([401, 403, 404].includes(res.status)) {
        throw unavailable(`RunPod endpoint rejected the request (${res.status}): ${detail}`);
      }
      throw gpuFailed(`RunPod ${path} failed (${res.status}): ${detail}`, retriableStatus(res.status));
    }
    return json;
  }

  // Does the worker know the genre router? Its image is rolled out apart from this
  // server, so an older one may still be running (see `routerMissing`).
  let routes = classifierEnabled;

  /** Cancels without an answer yet: the end of the process would swallow them. */
  const onTheirWay = new Set();

  /**
   * Give the GPU job up. Nobody waits for it on purpose: we are already on an
   * error path and a failing cancel must not replace the fault we are reporting.
   * What it buys is money — a job nobody waits for would otherwise run to the end.
   */
  const cancelQuietly = (jobId) => {
    const sent = call(`/cancel/${jobId}`, { method: 'POST' }).catch(() => {});
    onTheirWay.add(sent);
    sent.then(() => onTheirWay.delete(sent));
  };

  const adapter = {
    name: 'runpod',
    cancel: cancelQuietly,
    close: () => Promise.all(onTheirWay),

    async transcribe(wavBuffer, { onProgress, signal, model, gpuJob, onSubmitted, onNumbers, onAway } = {}) {
      onNumbers?.({ usd: 0 }); // no GPU has worked for it yet
      if (!apiKey || !endpointId) {
        throw unavailable('RunPod transcriber is not configured (RUNPOD_API_KEY / RUNPOD_ENDPOINT_ID)');
      }
      if (signal?.aborted) throw abortError();

      // Model choice -> worker payload. 'base'/'finetuned' pin a checkpoint;
      // 'auto' (the default) asks the worker's genre classifier to route the
      // snippet (A10). RUNPOD_CLASSIFIER=0 switches the router off, and a worker
      // image that predates it does the same after the first request.
      const auto = model !== 'base' && model !== 'finetuned' && routes;
      const chosenVersion = model === 'base' ? baseModelVersion : modelVersion;
      let payload = {};
      let jobId = gpuJob;
      if (!jobId) {
        const input = { audio_b64: Buffer.from(wavBuffer).toString('base64') };
        if (auto) {
          input.model_version = 'auto';
          const versions = {
            ...(modelVersion ? { finetuned: modelVersion } : {}),
            ...(baseModelVersion ? { base: baseModelVersion } : {}),
          };
          if (Object.keys(versions).length) input.model_versions = versions;
        } else if (chosenVersion) {
          input.model_version = chosenVersion;
        }

        onProgress?.('sending the snippet to the GPU …');
        // Without the job's signal: broken off here, the GPU may have the snippet
        // already, and nobody would know the id to cancel it or to ask for it.
        payload = await call('/run', { method: 'POST', body: { input }, timeoutMs: submitTimeoutMs });
        jobId = payload.id;
        if (!jobId) {
          // Nothing to cancel: we never learned what to cancel.
          throw gpuFailed(`RunPod /run returned no job id: ${JSON.stringify(payload).slice(0, 200)}`);
        }
        onSubmitted?.(jobId);
      }
      onNumbers?.({ usd: null }); // from here on it costs something, and RunPod says how much at the end

      const startedAt = Date.now();
      let { status } = payload; // unknown for a job from before a restart
      let narrated = null;

      try {
        // A dropped status request is a fault of the network, not of the job:
        // the GPU keeps working either way. So we keep asking — backing off to
        // `requestTimeoutMs` between tries — until the job answers or the
        // 5-minute budget is spent. An answer that will not change (see
        // `isTransient`) ends the job right there instead.
        let failures = 0; // in a row, reset by every answer
        let retries = 0; // over the whole job, for the log and the result meta
        let lastFailure = null;
        let waitMs = gpuJob ? 0 : pollIntervalMs; // the first time: it may be done long ago

        while (!TERMINAL.has(status)) {
          if (signal?.aborted) throw abortError();
          if (Date.now() - startedAt > maxWaitMs) {
            throw gpuTimeout(`RunPod job ${jobId} exceeded ${Math.round(maxWaitMs / 1000)} s`
              + (lastFailure ? ` — last answer: ${lastFailure.message}` : ''));
          }

          // IN_QUEUE means no worker has picked it up yet (cold start);
          // IN_PROGRESS means the model is running. Worth telling apart.
          const message = failures > 0
            ? 'the GPU is not answering — still trying …'
            : status === 'IN_PROGRESS'
              ? 'transcribing on the GPU …'
              : 'waiting for a GPU worker (cold start can take ~30 s) …';
          if (message !== narrated && waitMs > 0) {
            onProgress?.(message);
            narrated = message;
          }

          try {
            await delay(waitMs, undefined, { signal });
          } catch {
            throw abortError(); // the sleep is aborted with the job
          }

          try {
            payload = await call(`/status/${jobId}`, { signal });
            status = payload.status;
            failures = 0;
            lastFailure = null;
            waitMs = pollIntervalMs;
          } catch (e) {
            // RunPod keeps a result for half an hour and then answers 404.
            if (gpuJob && !isTransient(e) && !signal?.aborted) throw gone(e.message);
            if (!isTransient(e)) throw e;
            failures += 1;
            // One lost answer is nothing. After two in a row nobody knows how long it takes, and the
            // others need not wait for that: the GPU has this snippet, we only ask for its result.
            if (failures === 2) onAway?.();
            retries += 1;
            lastFailure = e;
            // Back off, but never past one request per `requestTimeoutMs`: a
            // flapping endpoint must not turn into a request flood.
            waitMs = Math.min(Math.max(waitMs, pollIntervalMs) * 2, requestTimeoutMs);
            log.warn(`status of job ${jobId} failed ${failures}x, retrying in ${waitMs} ms: ${e.message}`);
          }
        }

        const numbers = numbersOf(payload, usdPerHour);
        onNumbers?.(numbers);
        if (gpuJob && status === 'COMPLETED' && !payload.output) throw gone(`RunPod job ${jobId} has no output any more`);
        if (status !== 'COMPLETED') {
          const detail = payload.error ?? payload.output?.error ?? status;
          const text = `RunPod job ${jobId} ${status}: ${JSON.stringify(detail).slice(0, 300)}`;
          // RunPod's own execution limit is a timeout, not a broken model.
          throw status === 'TIMED_OUT' ? gpuTimeout(text) : gpuFailed(text);
        }

        const output = payload.output ?? {};
        // The worker reports bad input and internal failures as values, so they
        // are distinguishable from transport errors.
        if (auto && routerMissing(output)) {
          routes = false;
          log.warn('the GPU worker is older than the genre router: from now on every snippet goes to the '
            + 'fine-tuned model. Roll out the new worker image (app/gpu-worker/README.md), then restart.');
          return adapter.transcribe(wavBuffer, {
            onProgress,
            signal,
            model,
            onSubmitted,
            onAway,
            // The run that found no router is on the bill as well.
            onNumbers: (second) => onNumbers?.({
              ...second, usd: second.usd === null || numbers.usd === null ? null : numbers.usd + second.usd,
            }),
          });
        }
        if (output.error) {
          throw gpuFailed(`GPU worker error (${output.error_type ?? 'worker'}): ${output.error}`);
        }

        return {
          events: normalizeWorkerEvents(output.events),
          // Not rounded: score/grid.mjs begins its search here.
          tempoBpm: Number.isFinite(output.tempo_bpm) ? output.tempo_bpm : null,
          meta: {
            adapter: 'runpod',
            jobId,
            modelVersion: output.model_version ?? (auto ? null : chosenVersion) ?? null,
            classifier: normalizeClassifier(output.classifier),
            beatsS: output.beats_s ?? [],
            downbeatsS: output.downbeats_s ?? [],
            meterAssumed: output.meter_assumed ?? null,
            timings: output.timings ?? {},
            waitedMs: Date.now() - startedAt,
            ...(retries ? { statusRetries: retries } : {}),
          },
        };
      } catch (e) {
        // Every error path ends here, so there is exactly one place that can
        // forget the cancel. A job that already reached a terminal state costs
        // nothing more, so it is left alone, and so is one that is asked for
        // again when the server is back.
        if (!TERMINAL.has(status) && signal?.reason !== SERVER_STOPS) cancelQuietly(jobId);
        throw e;
      }
    },
  };
  return adapter;
}
