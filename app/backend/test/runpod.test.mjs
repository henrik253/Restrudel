// runpod.test.mjs — the RunPod adapter against a fake RunPod API.
//
// A real HTTP server (not a stubbed fetch) so the test exercises the actual
// request/response path: headers, JSON framing, status codes, polling.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';

import { createRunpodTranscriber, normalizeClassifier, normalizeWorkerEvents } from '../src/transcribe/runpod.mjs';
import { makeTestWav, testConfig } from './helpers.mjs';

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
    assert.equal(result.tempoBpm, 117); // rounded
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
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-4', status: 'IN_QUEUE' }),
      status: (send) => {
        ac.abort(); // abort while the job is still queued
        send(200, { status: 'IN_QUEUE' });
      },
    }, async ({ baseUrl, seen: s }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl).transcribe(WAV, { signal: ac.signal }),
        (err) => err.code === 'cancelled',
      );
      // The cancel is fire-and-forget; give the event loop a tick to send it.
      await new Promise((r) => setTimeout(r, 30));
      return { seen: s };
    });
    assert.ok(seen.cancels.some((u) => u.includes('job-4')), 'expected /cancel/job-4');
  });

  it('gives up (and cancels) after maxWaitMs', async () => {
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-5', status: 'IN_QUEUE' }),
      status: (send) => send(200, { status: 'IN_QUEUE' }),
    }, async ({ baseUrl, seen: s }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 20 }).transcribe(WAV),
        (err) => err.code === 'gpu_timeout' && /exceeded/.test(err.message),
      );
      await new Promise((r) => setTimeout(r, 30));
      return { seen: s };
    });
    assert.ok(seen.cancels.some((u) => u.includes('job-5')));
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
    }, ({ baseUrl }) => transcriberFor(baseUrl, { requestTimeoutMs: 60 }).transcribe(WAV));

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
    }, ({ baseUrl }) => transcriberFor(baseUrl, { requestTimeoutMs: 60 })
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
    }, ({ baseUrl }) => transcriberFor(baseUrl, { requestTimeoutMs: 150 }).transcribe(WAV));
    const elapsed = Date.now() - t0;

    assert.equal(result.events.length, 2);
    assert.equal(result.meta.statusRetries, 1);
    assert.ok(elapsed >= 150, `the hanging request was cut too early (${elapsed} ms)`);
    assert.ok(elapsed < 3000, `the adapter waited for the hanging request (${elapsed} ms)`);
  });

  it('never asks faster than one request per requestTimeoutMs while it fails', async () => {
    const stamps = [];
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-backoff', status: 'IN_QUEUE' }),
      status: (send, n, { res }) => {
        stamps.push(Date.now());
        return res.destroy();
      },
    }, async ({ baseUrl, seen: s }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 400, requestTimeoutMs: 100, pollIntervalMs: 10 })
          .transcribe(WAV),
        (err) => err.code === 'gpu_timeout' && /last answer/.test(err.message),
      );
      await new Promise((r) => setTimeout(r, 50));
      return { seen: s };
    });

    // 10, 20, 40, 80, then capped at 100 ms — so four tries need at least 150 ms
    // and a 400 ms budget can never hold more than ~12 of them.
    assert.ok(stamps.length >= 3, `expected several tries, got ${stamps.length}`);
    assert.ok(stamps.length <= 12, `the backoff did not hold: ${stamps.length} tries in 400 ms`);
    const gaps = stamps.slice(1).map((t, i) => t - stamps[i]);
    assert.ok(Math.max(...gaps) <= 400, `a gap grew past the cap: ${gaps.join(',')}`);
    // Giving up means giving the GPU up too.
    assert.ok(seen.cancels.some((u) => u.includes('job-backoff')), 'expected /cancel/job-backoff');
  });

  it('does not retry a configuration problem that appears mid-poll', async () => {
    const { seen } = await withFakeRunpod({
      run: (send) => send(200, { id: 'job-401', status: 'IN_QUEUE' }),
      status: (send) => send(401, { error: 'invalid api key' }),
    }, async ({ baseUrl, seen: s }) => {
      await assert.rejects(
        () => transcriberFor(baseUrl, { maxWaitMs: 5000 }).transcribe(WAV),
        (err) => err.code === 'transcriber_unavailable',
      );
      await new Promise((r) => setTimeout(r, 30));
      return { seen: s };
    });
    assert.equal(seen.statusPolls, 1, 'a wrong key does not get better by asking again');
    assert.ok(seen.cancels.some((u) => u.includes('job-401')), 'the GPU job is still given up');
  });

  it('asks a permanent answer only once, and says what it was', async () => {
    // A 400 or an unknown job id does not get better in five minutes. Asking
    // anyway would spend the whole budget and then report `gpu_timeout` — "too
    // slow" — which is not what happened.
    for (const [status, body] of [[400, { error: 'invalid input' }], [404, { error: 'no such job' }]]) {
      const id = `job-${status}`;
      const { seen } = await withFakeRunpod({
        run: (send) => send(200, { id, status: 'IN_QUEUE' }),
        status: (send) => send(status, body),
      }, async ({ baseUrl, seen: s }) => {
        const t0 = Date.now();
        await assert.rejects(
          () => transcriberFor(baseUrl, { maxWaitMs: 5000 }).transcribe(WAV),
          // 404 is a configuration problem (wrong endpoint), 400 a broken
          // request — either way, not a timeout.
          (err) => err.code === (status === 404 ? 'transcriber_unavailable' : 'gpu_failed')
            && new RegExp(String(status)).test(err.message),
          `status ${status}`,
        );
        assert.ok(Date.now() - t0 < 1000, `status ${status} was retried instead of failing at once`);
        await new Promise((r) => setTimeout(r, 30));
        return { seen: s };
      });
      assert.equal(seen.statusPolls, 1, `status ${status}: asked more than once`);
      assert.ok(seen.cancels.some((u) => u.includes(id)), `status ${status}: the GPU job is given up`);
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
      const { seen } = await withFakeRunpod({
        run: (send) => send(200, { id, status: 'IN_QUEUE' }),
        status,
      }, async ({ baseUrl, seen: s }) => {
        await assert.rejects(
          () => transcriberFor(baseUrl, { maxWaitMs: 120, requestTimeoutMs: 60 }).transcribe(WAV),
          (err) => err.code === 'gpu_timeout',
          name,
        );
        await new Promise((r) => setTimeout(r, 50));
        return { seen: s };
      });
      assert.ok(seen.cancels.some((u) => u.includes(id)), `${name}: expected /cancel/${id}`);
    }
  });
});
