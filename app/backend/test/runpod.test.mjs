// runpod.test.mjs — the RunPod adapter against a fake RunPod API.
//
// A real HTTP server (not a stubbed fetch) so the test exercises the actual
// request/response path: headers, JSON framing, status codes, polling.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { SERVER_STOPS } from '../src/lib/stop.mjs';
import { createRunpodTranscriber, normalizeClassifier, normalizeWorkerEvents } from '../src/transcribe/runpod.mjs';
import { makeTestWav, testConfig, until } from './helpers.mjs';

const WAV = makeTestWav(4);

/** Fake RunPod endpoint. `script` decides what /status returns per poll. */
async function withFakeRunpod(handlers, fn) {
  const seen = { runBodies: [], statusPolls: 0, cancels: [], auth: [] };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    seen.auth.push(req.headers.authorization);

    const send = (status, payload) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (req.url.endsWith('/run')) {
      seen.runBodies.push(body);
      return handlers.run(send, body);
    }
    if (req.url.includes('/status/')) {
      const n = seen.statusPolls++;
      // `res` lets a test play a broken network: drop the connection, or never
      // answer at all.
      return handlers.status(send, n, { req, res });
    }
    if (req.url.includes('/cancel/')) {
      seen.cancels.push(req.url);
      return send(200, { status: 'CANCELLED' });
    }
    return send(404, { error: 'unexpected path' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    return await fn({ baseUrl: `http://127.0.0.1:${port}`, seen });
  } finally {
    server.close();
  }
}

/**
 * Did the GPU job get cancelled? The adapter sends the cancel and forgets it, so
 * wait for it to arrive: a fixed pause is too short on a busy machine.
 */
async function cancelArrives(seen, id) {
  const there = () => seen.cancels.some((u) => u.includes(id));
  for (let i = 0; i < 500 && !there(); i++) await delay(10);
  return there();
}

const transcriberFor = (baseUrl, extra = {}) =>
  createRunpodTranscriber(testConfig({
    runpod: {
      apiKey: 'test-key',
      endpointId: 'ep123',
      modelVersion: 'v2mix_s42-20260722',
      baseUrl,
      pollIntervalMs: 5,
      ...extra,
    },
  }));

const WORKER_OUTPUT = {
  events: [
    { onset_s: 0.5, offset_s: 1.0, pitch: 36, velocity: 96, program: 2, is_drum: false },
    { onset_s: 0.5, offset_s: 0.51, pitch: 38, velocity: 96, program: 128, is_drum: true },
  ],
  tempo_bpm: 117.19,
  beats_s: [0.5, 1.0],
  downbeats_s: [0.5],
  meter_assumed: '4/4',
  model_version: 'v2mix_s42-20260722',
  timings: { infer_s: 6.1, device: 'cuda' },
};

describe('runpod adapter — event normalization', () => {
  it('maps the worker schema onto canonical NoteEvents', () => {
    const events = normalizeWorkerEvents(WORKER_OUTPUT.events);
    assert.equal(events.length, 2);
    assert.deepEqual(events[0], {
      onset: 0.5, duration: 0.5, pitch: 36, velocity: 96, channel: 'pitched', program: 2,
    });
    // is_drum -> channel; the worker's 128 drum marker is not a GM program.
    assert.equal(events[1].channel, 'drums');
    assert.equal(events[1].program, undefined);
  });

  it('survives missing/garbage events', () => {
    assert.deepEqual(normalizeWorkerEvents(undefined), []);
    assert.deepEqual(normalizeWorkerEvents([{ onset_s: NaN, pitch: 1 }]), []);
    // A zero-length note keeps a usable duration rather than becoming silent.
    const [e] = normalizeWorkerEvents([{ onset_s: 1, offset_s: 1, pitch: 60, velocity: 90 }]);
    assert.ok(e.duration > 0);
    const odd = [[200, 999], [-10, 0]].map(([pitch, velocity]) => ({ onset_s: 0, offset_s: 1, pitch, velocity }));
    assert.deepEqual(normalizeWorkerEvents(odd).map((n) => [n.pitch, n.velocity]), [[127, 127], [0, 1]]);
    // One note of an hour would be 1,800 bars.
    const far = [[4, 3600], [3600, 3601]].map(([onset_s, offset_s]) => ({ onset_s, offset_s, pitch: 60 }));
    assert.deepEqual(normalizeWorkerEvents(far).map((n) => [n.onset, n.duration]), [[4, 56]]);
  });

  it('normalizes the classifier block defensively', () => {
    assert.equal(normalizeClassifier(undefined), null);
    assert.equal(normalizeClassifier('garbage'), null);
    // Router fallback (e.g. base checkpoint missing): route + reason survive.
    assert.deepEqual(normalizeClassifier({ route: 'finetuned', error: 'base-2024 not found' }),
      { route: 'finetuned', error: 'base-2024 not found' });
    // Anything that is not exactly 'base' routes to finetuned.
    assert.equal(normalizeClassifier({ route: 'v2mix' }).route, 'finetuned');
  });
});

describe('runpod adapter — job lifecycle', () => {
  it('reports unavailable when unconfigured', async () => {
    const t = createRunpodTranscriber(testConfig({ runpod: { apiKey: '', endpointId: '' } }));
    await assert.rejects(() => t.transcribe(WAV), (err) => err.code === 'transcriber_unavailable');
  });

  it('submits, polls to COMPLETED, and returns normalized results', async () => {
    const progress = [];
    const result = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-1', status: 'IN_QUEUE' }),
      status: (send, n) => send(200, n === 0
        ? { status: 'IN_PROGRESS' }
        : { status: 'COMPLETED', output: WORKER_OUTPUT }),
    }, ({ baseUrl, seen }) => transcriberFor(baseUrl)
      .transcribe(WAV, { onProgress: (m) => progress.push(m) })
      .then((r) => ({ ...r, seen })));

    assert.equal(result.events.length, 2);
    assert.equal(result.tempoBpm, 117.19, 'as it was heard: the notes decide what is meant');
    assert.equal(result.meta.adapter, 'runpod');
    assert.equal(result.meta.jobId, 'job-1');
    assert.equal(result.meta.modelVersion, 'v2mix_s42-20260722');
    assert.deepEqual(result.meta.downbeatsS, [0.5]);
    assert.equal(result.meta.timings.device, 'cuda');

    // The default request engages the genre router: 'auto' + both targets.
    const [runBody] = result.seen.runBodies;
    assert.equal(runBody.input.model_version, 'auto');
    assert.deepEqual(runBody.input.model_versions,
      { finetuned: 'v2mix_s42-20260722', base: 'base-2024' });
    assert.ok(Buffer.from(runBody.input.audio_b64, 'base64').subarray(0, 4).toString() === 'RIFF');
    assert.equal(result.seen.auth[0], 'Bearer test-key');

    // Cold start and inference are narrated differently.
    assert.ok(progress.some((m) => m.includes('cold start')));
    assert.ok(progress.some((m) => m.includes('transcribing')));
  });

  it('pins the checkpoint (and skips the router) on a manual override', async () => {
    for (const [model, version] of [['base', 'base-2024'], ['finetuned', 'v2mix_s42-20260722']]) {
      const { seen } = await withFakeRunpod({
        run: (send) => send(200, { id: 'job-pin', status: 'IN_QUEUE' }),
        status: (send) => send(200, { status: 'COMPLETED', output: WORKER_OUTPUT }),
      }, ({ baseUrl, seen: s }) => transcriberFor(baseUrl)
        .transcribe(WAV, { model })
        .then(() => ({ seen: s })));
      const [runBody] = seen.runBodies;
      assert.equal(runBody.input.model_version, version, `model=${model}`);
      assert.equal(runBody.input.model_versions, undefined, `model=${model} sends no targets`);
    }
  });

  it('goes on with the fine-tuned model when the worker is older than the router', async () => {
    // What the worker image of July 2026 answers (model_registry.py: resolve).
    const old = {
      error: "FileNotFoundError: model_version 'auto' not found at /runpod-volume/checkpoints/auto. "
        + "Available: ['v2mix_s42-20260722']",
      error_type: 'worker',
    };
    let asked = 0;
    const submitted = [];
    const { first, second, seen } = await withFakeRunpod({
      run: (send) => send(200, { id: `rp-${++asked}`, status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'COMPLETED', output: asked === 1 ? old : WORKER_OUTPUT }),
    }, async ({ baseUrl, seen: s }) => {
      const gpu = transcriberFor(baseUrl);
      return {
        first: await gpu.transcribe(WAV, { onSubmitted: (id) => submitted.push(id) }),
        second: await gpu.transcribe(WAV, { model: 'auto' }),
        seen: s,
      };
    });

    assert.equal(first.events.length, 2);
    assert.equal(first.meta.modelVersion, 'v2mix_s42-20260722');
    assert.equal(second.events.length, 2);
    // Asked once, then remembered: only the first conversion after a start makes the detour.
    assert.deepEqual(seen.runBodies.map((b) => b.input.model_version), ['auto', 'v2mix_s42-20260722', 'v2mix_s42-20260722']);
    assert.deepEqual(submitted, ['rp-1', 'rp-2'], 'a restart asks for the job that counts');
    assert.deepEqual(seen.cancels, []);
  });

  it('a missing base checkpoint is still an error, not a reason to take the other model', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'rp-1', status: 'IN_QUEUE' }),
      status: (send) => send(200, {
        status: 'COMPLETED',
        output: { error: "FileNotFoundError: model_version 'base-2024' not found at /x", error_type: 'worker' },
      }),
    }, async ({ baseUrl, seen }) => {
      const gpu = transcriberFor(baseUrl, { baseModelVersion: 'base-2024' });
      await assert.rejects(gpu.transcribe(WAV, { model: 'base' }), /base-2024/);
      assert.equal(seen.runBodies.length, 1);
    });
  });

  it('surfaces the worker classifier decision in meta (auto mode)', async () => {
    const output = {
      ...WORKER_OUTPUT,
      model_version: 'base-2024',
      classifier: {
        predicted_class: 'classic', route: 'base', p_base: 0.88, tau: 0.3, crops: 3,
        probs: { electronic: 0.06, classic: 0.85, acoustic_band: 0.03, electronic_drums: 0.06 },
      },
    };
    const result = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-clf', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'COMPLETED', output }),
    }, ({ baseUrl }) => transcriberFor(baseUrl).transcribe(WAV, { model: 'auto' }));

    assert.equal(result.meta.modelVersion, 'base-2024'); // what actually ran
    assert.deepEqual(result.meta.classifier, {
      route: 'base', predictedClass: 'classic', pBase: 0.88, tau: 0.3, crops: 3,
      probs: { electronic: 0.06, classic: 0.85, acoustic_band: 0.03, electronic_drums: 0.06 },
    });
  });

  it('RUNPOD_CLASSIFIER=0 keeps the legacy pin-to-finetuned behavior', async () => {
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-legacy', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'COMPLETED', output: WORKER_OUTPUT }),
    }, ({ baseUrl, seen: s }) => transcriberFor(baseUrl, { classifierEnabled: false })
      .transcribe(WAV, { model: 'auto' })
      .then(() => ({ seen: s })));
    const [runBody] = seen.runBodies;
    assert.equal(runBody.input.model_version, 'v2mix_s42-20260722');
    assert.equal(runBody.input.model_versions, undefined);
  });

  it('surfaces a worker-reported error instead of returning empty events', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-2', status: 'IN_QUEUE' }),
      status: (send) => send(200, {
        status: 'COMPLETED',
        output: { error: 'audio must be a WAV file (missing RIFF header)', error_type: 'input' },
      }),
    }, ({ baseUrl }) => assert.rejects(
      () => transcriberFor(baseUrl).transcribe(WAV),
      (err) => err.code === 'gpu_failed' && /GPU worker error \(input\).*RIFF/s.test(err.message),
    ));
  });

  it('throws on a FAILED job', async () => {
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-3', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'FAILED', error: 'CUDA out of memory' }),
    }, async ({ baseUrl, seen: s }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl).transcribe(WAV),
        (err) => err.code === 'gpu_failed' && /FAILED.*CUDA out of memory/s.test(err.message),
      );
      await new Promise((r) => setTimeout(r, 30));
      return { seen: s };
    });
    // The job is finished on RunPod's side: cancelling it would only cost a
    // request. Nothing to give up here.
    assert.deepEqual(seen.cancels, []);
  });

  it("calls RunPod's own timeout a timeout, not a broken model", async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-3b', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'TIMED_OUT' }),
    }, ({ baseUrl }) => assert.rejects(
      () => transcriberFor(baseUrl).transcribe(WAV),
      (err) => err.code === 'gpu_timeout',
    ));
  });

  it('treats auth failures as configuration problems', async () => {
    await withFakeRunpod({
      run: (send) => send(401, { error: 'invalid api key' }),
      status: (send) => send(200, {}),
    }, ({ baseUrl }) => assert.rejects(
      () => transcriberFor(baseUrl).transcribe(WAV),
      (err) => err.code === 'transcriber_unavailable' && /401/.test(err.message),
    ));
  });

  it('cancels the remote job when the client aborts', async () => {
    const ac = new AbortController();
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-4', status: 'IN_QUEUE' }),
      status: (send) => {
        ac.abort(); // abort while the job is still queued
        send(200, { status: 'IN_QUEUE' });
      },
    }, async ({ baseUrl, seen }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl).transcribe(WAV, { signal: ac.signal }),
        (err) => err.code === 'cancelled',
      );
      assert.ok(await cancelArrives(seen, 'job-4'), 'expected /cancel/job-4');
    });
  });

  it('gives up (and cancels) after maxWaitMs', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-5', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'IN_QUEUE' }),
    }, async ({ baseUrl, seen }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 20 }).transcribe(WAV),
        (err) => err.code === 'gpu_timeout' && /exceeded/.test(err.message),
      );
      assert.ok(await cancelArrives(seen, 'job-5'), 'expected /cancel/job-5');
    });
  });

  it('fails loudly when /run returns no job id', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { status: 'IN_QUEUE' }),
      status: (send) => send(200, {}),
    }, ({ baseUrl }) => assert.rejects(
      () => transcriberFor(baseUrl).transcribe(WAV),
      /no job id/,
    ));
  });
});

// A1/step 1: the GPU keeps working while the network between us and RunPod
// does not. Losing a status request used to end the conversion — and leave the
// GPU running, billed, for nobody.
describe('runpod adapter — a short network fault does not end the conversion', () => {
  it('rides out dropped status requests and reports how many', async () => {
    const result = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-net', status: 'IN_QUEUE' }),
      status: (send, n, { res }) => (n < 3
        ? res.destroy() // the connection dies mid-request, three times in a row
        : send(200, { status: 'COMPLETED', output: WORKER_OUTPUT })),
    }, ({ baseUrl }) => transcriberFor(baseUrl).transcribe(WAV));

    assert.equal(result.events.length, 2, 'the conversion finished anyway');
    assert.equal(result.meta.statusRetries, 3);
  });

  it('tells the visitor that the GPU is not answering', async () => {
    const progress = [];
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-net2', status: 'IN_QUEUE' }),
      status: (send, n, { res }) => (n < 2
        ? res.destroy()
        : send(200, { status: 'COMPLETED', output: WORKER_OUTPUT })),
    }, ({ baseUrl }) => transcriberFor(baseUrl)
      .transcribe(WAV, { onProgress: (m) => progress.push(m) }));
    assert.ok(progress.some((m) => /not answering/.test(m)), progress.join(' | '));
  });

  it('cuts off a status request that never answers, instead of waiting for it', async () => {
    const t0 = Date.now();
    const result = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-hang', status: 'IN_QUEUE' }),
      status: (send, n, { res }) => {
        if (n === 0) {
          // A half-open connection: no answer, no error. The safety net below
          // only frees the socket if the adapter did NOT give up on its own.
          setTimeout(() => res.destroy(), 5000).unref();
          return;
        }
        return send(200, { status: 'COMPLETED', output: WORKER_OUTPUT });
      },
    }, ({ baseUrl }) => transcriberFor(baseUrl, { requestTimeoutMs: 500 }).transcribe(WAV));
    const elapsed = Date.now() - t0;

    assert.equal(result.events.length, 2);
    assert.equal(result.meta.statusRetries, 1);
    assert.ok(elapsed >= 499, `the hanging request was cut too early (${elapsed} ms)`);
    assert.ok(elapsed < 4500, `the adapter waited for the hanging request (${elapsed} ms)`);
  });

  it('waits longer after each failure, but never longer than requestTimeoutMs', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-backoff', status: 'IN_QUEUE' }),
      status: (send, n, { res }) => res.destroy(),
    }, async ({ baseUrl, seen }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 1200, requestTimeoutMs: 50, pollIntervalMs: 10 })
          .transcribe(WAV),
        (err) => err.code === 'gpu_timeout' && /last answer/.test(err.message),
      );
      // Pauses of 10, 20 and 40 ms, then 50 ms each: at most 26 tries fit into
      // 1200 ms. Without the backoff it would be about 100, and if the pauses
      // went on doubling, 7.
      const tries = seen.statusPolls;
      assert.ok(tries <= 27, `the pauses do not grow: ${tries} tries in 1200 ms`);
      assert.ok(tries >= 8, `the pauses grow past the limit: ${tries} tries in 1200 ms`);
      // Giving up means giving the GPU up too.
      assert.ok(await cancelArrives(seen, 'job-backoff'), 'expected /cancel/job-backoff');
    });
  });

  it('does not retry a configuration problem that appears mid-poll', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-401', status: 'IN_QUEUE' }),
      status: (send) => send(401, { error: 'invalid api key' }),
    }, async ({ baseUrl, seen }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 5000 }).transcribe(WAV),
        (err) => err.code === 'transcriber_unavailable',
      );
      assert.equal(seen.statusPolls, 1, 'a wrong key does not get better by asking again');
      assert.ok(await cancelArrives(seen, 'job-401'), 'the GPU job is still given up');
    });
  });

  it('asks a permanent answer only once, and says what it was', async () => {
    // A 400 or an unknown job id does not get better in five minutes. Asking
    // anyway would spend the whole budget and then report `gpu_timeout` — "too
    // slow" — which is not what happened.
    for (const [status, body] of [[400, { error: 'invalid input' }], [404, { error: 'no such job' }]]) {
      const id = `job-${status}`;
      await withFakeRunpod({
        run: (send) => send(200, { id, status: 'IN_QUEUE' }),
        status: (send) => send(status, body),
      }, async ({ baseUrl, seen }) => {
        await assert.rejects(
          () => transcriberFor(baseUrl, { maxWaitMs: 5000 }).transcribe(WAV),
          // 404 is a configuration problem (wrong endpoint), 400 a broken
          // request — either way, not a timeout.
          (err) => err.code === (status === 404 ? 'transcriber_unavailable' : 'gpu_failed')
            && new RegExp(String(status)).test(err.message),
          `status ${status}`,
        );
        assert.equal(seen.statusPolls, 1, `status ${status}: asked more than once`);
        assert.ok(await cancelArrives(seen, id), `status ${status}: the GPU job is given up`);
      });
    }
  });

  it('gives the GPU up on every error path', async () => {
    const paths = {
      // A proxy's HTML error page: the body is not JSON and the status is the
      // proxy's own, so this is a fault worth sitting out.
      'garbage instead of JSON': (send, n, { res }) => {
        res.writeHead(502, { 'Content-Type': 'text/html' });
        res.end('<html>502 Bad Gateway</html>');
      },
      'a server error that never stops': (send) => send(500, { error: 'boom' }),
      'too many requests': (send) => send(429, { error: 'rate limited' }),
      'a connection that keeps dying': (send, n, { res }) => res.destroy(),
    };
    for (const [name, status] of Object.entries(paths)) {
      const id = `job-${name.replace(/\W+/g, '-')}`;
      await withFakeRunpod({
        run: (send) => send(200, { id, status: 'IN_QUEUE' }),
        status,
      }, async ({ baseUrl, seen }) => {
        await assert.rejects(
          () => transcriberFor(baseUrl, { maxWaitMs: 120 }).transcribe(WAV),
          (err) => err.code === 'gpu_timeout',
          name,
        );
        assert.ok(await cancelArrives(seen, id), `${name}: expected /cancel/${id}`);
      });
    }
  });
});

// The GPU works on while our server is away, and RunPod keeps the result for
// half an hour. Paying for the same snippet twice is never necessary then.
describe('runpod adapter — the server is away for a moment', () => {
  it('asks for a job it knows, at once, and sends no audio', { timeout: 30_000 }, async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'a-second-one', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'COMPLETED', output: WORKER_OUTPUT }),
    }, async ({ baseUrl, seen }) => {
      // With this interval a result that is only fetched after the first pause comes too late.
      const result = await transcriberFor(baseUrl, { pollIntervalMs: 60_000 })
        .transcribe(null, { gpuJob: 'job-before' });
      assert.equal(result.events.length, 2);
      assert.equal(result.meta.jobId, 'job-before');
      assert.deepEqual(seen.runBodies, []);
      assert.equal(seen.statusPolls, 1);
    });
  });

  it('waits for a job it knows as for any other: only the first question comes at once', async () => {
    const asked = [];
    await withFakeRunpod({
      run: (send) => send(500, {}),
      status: (send, n, { res }) => {
        asked.push(performance.now());
        if (n === 1) return res.destroy();
        return send(200, n < 4 ? { status: 'IN_PROGRESS' } : { status: 'COMPLETED', output: WORKER_OUTPUT });
      },
    }, async ({ baseUrl }) => {
      const result = await transcriberFor(baseUrl, { pollIntervalMs: 50 }).transcribe(null, { gpuJob: 'job-before' });
      assert.equal(result.events.length, 2);
      const pauses = asked.slice(1).map((at, i) => Math.round(at - asked[i]));
      assert.equal(pauses.length, 4);
      assert.ok(pauses.every((ms) => ms >= 45), `a GPU that answers at once would be asked without end: ${pauses} ms`);
    });
  });

  it('says so when the GPU has forgotten the job, which is no error for the visitor', async () => {
    const answers = {
      'no such job': (send) => send(404, { error: 'job not found' }),
      'the result is deleted': (send) => send(200, { status: 'COMPLETED' }),
    };
    for (const [name, status] of Object.entries(answers)) {
      await withFakeRunpod({ run: (send) => send(500, {}), status }, ({ baseUrl }) => assert.rejects(
        () => transcriberFor(baseUrl).transcribe(null, { gpuJob: 'job-before' }),
        (err) => err.code === 'gpu_job_gone',
        name,
      ));
    }
  });

  it('leaves the GPU working when it is the server that stops', async () => {
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-stop', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'IN_PROGRESS' }),
    }, async ({ baseUrl, seen }) => {
      const transcriber = transcriberFor(baseUrl);
      const stop = new AbortController();
      let known;
      const running = transcriber.transcribe(WAV, { signal: stop.signal, onSubmitted: (id) => { known = id; } });
      await until('the GPU to work', () => seen.statusPolls > 0);
      assert.equal(known, 'job-stop', 'the id is there as soon as the GPU has the job');
      stop.abort(SERVER_STOPS);
      await assert.rejects(running, (err) => err.code === 'cancelled');
      await transcriber.close(); // every cancel would be out now
      assert.deepEqual(seen.cancels, []);
    });
  });

  it('a stop while the snippet is on its way still learns the id, a cancel still reaches the GPU', async () => {
    for (const [reason, cancels] of [[SERVER_STOPS, 0], [undefined, 1]]) {
      let release;
      await withFakeRunpod({
        run: (send) => { release = () => send(200, { id: 'job-late', status: 'IN_QUEUE' }); },
        status: (send) => send(200, { status: 'IN_PROGRESS' }),
      }, async ({ baseUrl, seen }) => {
        const transcriber = transcriberFor(baseUrl);
        const stop = new AbortController();
        let known;
        const running = transcriber.transcribe(WAV, { signal: stop.signal, onSubmitted: (id) => { known = id; } });
        await until('the snippet to arrive', () => release);
        stop.abort(reason);
        release();
        await assert.rejects(running, (err) => err.code === 'cancelled');
        assert.equal(known, 'job-late');
        await transcriber.close();
        assert.equal(seen.cancels.length, cancels, `${reason ? 'stop' : 'cancel'}: ${seen.cancels}`);
      });
    }
  });
});

describe('runpod adapter — what a run took and cost', () => {
  const numbersOf = async (answer, usdPerHour = 0.72) => {
    let numbers;
    await withFakeRunpod({
      run: (send) => send(200, { id: 'job-numbers', status: 'IN_QUEUE' }),
      status: (send) => send(200, answer),
    }, ({ baseUrl }) => transcriberFor(baseUrl, { usdPerHour })
      .transcribe(WAV, { onNumbers: (n) => { numbers = n; } }).catch(() => {}));
    return numbers;
  };

  it('passes on the times of RunPod and of the worker, and an estimated cost', async () => {
    const { usd, ...rest } = await numbersOf({
      status: 'COMPLETED',
      delayTime: 4000,
      executionTime: 6000,
      output: { ...WORKER_OUTPUT, timings: { infer_s: 5.1, model_load_s: 0, device: 'cuda' } },
    });
    assert.deepEqual(rest, {
      model: 'v2mix_s42-20260722', gpuDelayMs: 4000, gpuExecutionMs: 6000, worker: { infer_s: 5.1, model_load_s: 0 },
    });
    assert.ok(Math.abs(usd - 0.002) < 1e-9, `10 seconds at $0.72 per hour are $0.002, not ${usd}`);
  });

  it('counts a run that failed, too', async () => {
    const { usd } = await numbersOf({ status: 'FAILED', error: 'out of memory', delayTime: 1000, executionTime: 4000 });
    assert.ok(Math.abs(usd - 0.001) < 1e-9);
  });

  it('knows no cost without the times of RunPod', async () => {
    assert.equal((await numbersOf({ status: 'COMPLETED', output: WORKER_OUTPUT })).usd, null);
  });
});
