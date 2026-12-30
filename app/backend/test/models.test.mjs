// models.test.mjs — the table of models: a new one is one new entry, and nothing else knows a name.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadConfig } from '../src/config.mjs';
import { Examples } from '../src/examples.mjs';
import { MODELS } from '../src/models.mjs';
import { createApp } from '../src/server.mjs';
import { createGpuTranscriber } from '../src/transcribe/gpu.mjs';
import { closeAfterEach, encodeJobCreate, fakeRunpod, makeTestWav, openTab } from './helpers.mjs';

const closing = closeAfterEach();

/** What deploy/setup_server.sh has written on the server, with keys that are none. */
const ENV_OF_TODAY = {
  TRANSCRIBER: 'runpod',
  RUNPOD_API_KEY: 'key',
  RUNPOD_ENDPOINT_ID: 'endpoint',
  RUNPOD_MODEL_VERSION: 'v2mix_s42-20260722',
};

describe('the table of models', () => {
  it('says of every model what it is, what it can do, and whose it is', () => {
    for (const [name, model] of Object.entries(MODELS)) {
      assert.equal(typeof model.about, 'string', name);
      assert.equal(typeof model.run, 'function', name);
      assert.ok(model.licence === null || model.licence, `${name}: null says that nobody has found one`);
      assert.equal(typeof model.can.drums, 'boolean', name);
      assert.ok(model.can.instruments && model.can.longestSec > 0, name);
      assert.ok(model.atOnce >= 1, name);
      if (model.where) assert.ok(model.usdPerHour > 0, `${name}: a GPU costs something`);
    }
  });

  it('the settings of today mean what they meant', () => {
    const { transcriber, atOnce, runpod, limits } = loadConfig(ENV_OF_TODAY);
    assert.deepEqual([transcriber, atOnce, limits.maxSnippetSec], ['runpod', 2, 10]);
    assert.deepEqual(runpod, {
      apiKey: 'key',
      endpointId: 'endpoint',
      modelVersion: 'v2mix_s42-20260722',
      baseModelVersion: 'base-2024',
      classifierEnabled: true,
      baseUrl: 'https://api.runpod.ai/v2',
      pollIntervalMs: 1500,
      maxWaitMs: 300_000,
      requestTimeoutMs: 10_000,
      submitTimeoutMs: 60_000,
      usdPerHour: 0.75,
    });
    assert.equal(loadConfig({ ...ENV_OF_TODAY, RUNPOD_CLASSIFIER: '0' }).runpod.classifierEnabled, false);
  });

  it('and so the kept answers of the examples stay: nobody pays for them again', () => {
    const { converter } = new Examples({ config: loadConfig(ENV_OF_TODAY) });
    assert.equal(converter, '[3,"v2mix_s42-20260722","base-2024",true,"claude-haiku-5-5","low"]');
  });

  it('a name that is not in it ends the start with a sentence', () => {
    assert.throws(() => loadConfig({ TRANSCRIBER: 'yourmt4' }), {
      message: 'TRANSCRIBER=yourmt4 cannot be used. It has to be one of: runpod, local, mock.',
    });
  });

  it('says how many it takes at once, and a setting changes that for a GPU', () => {
    const atOnce = (TRANSCRIBER, GPU_AT_ONCE) => loadConfig({ TRANSCRIBER, GPU_AT_ONCE }).atOnce;
    assert.deepEqual([atOnce('runpod'), atOnce('runpod', '3'), atOnce('local', '3')], [2, 3, 1]);
    for (const wrong of ['0', '1.5']) assert.throws(() => atOnce('runpod', wrong), /GPU_AT_ONCE=.* It has to be a whole number from 1 on/);
  });

  it('a second model is one entry: a whole conversion goes through it', async (t) => {
    MODELS.drummer = {
      about: 'made up: hears drums only',
      run: createGpuTranscriber,
      where: (env) => ({ endpointId: env.DRUMMER_ENDPOINT_ID, modelVersion: 'drums-7', classifierEnabled: false }),
      licence: null,
      can: { drums: true, instruments: 'none', longestSec: 5 },
      atOnce: 1,
      usdPerHour: 3.6,
    };
    t.after(() => { delete MODELS.drummer; });
    const gpu = closing(await fakeRunpod({ output: {
      events: [{ onset_s: 0, offset_s: 0.1, pitch: 36, velocity: 100, program: 128, is_drum: true }], tempo_bpm: 120,
    } }));
    const app = closing(createApp(loadConfig({
      TRANSCRIBER: 'drummer', DRUMMER_ENDPOINT_ID: 'far-away', RUNPOD_API_KEY: 'key', RUNPOD_BASE_URL: gpu.url,
      RUNPOD_POLL_INTERVAL_MS: '5', LLM_PROVIDER: 'fake', CODEGEN: 'm2s', DATA_GEN_DIR: '/nonexistent', LOG_LEVEL: 'error',
    })));
    await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
    const { port } = app.server.address();
    const tab = closing(await openTab(port));
    const [hello] = tab.inbox.all;
    assert.deepEqual([hello.transcriber, hello.limits.maxSnippetSec], ['drummer', 5]);
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()).transcriber, 'drummer');

    tab.ws.send(encodeJobCreate({ requestId: 'long' }, makeTestWav(6)));
    assert.equal((await tab.inbox.next((m) => m.type === 'job.error')).code, 'snippet_out_of_range');
    tab.ws.send(encodeJobCreate({ requestId: 'r' }, makeTestWav(4)));
    const result = await tab.inbox.next((m) => m.type === 'job.result' || (m.type === 'job.error' && m.jobId));
    assert.equal(result.type, 'job.result', JSON.stringify(result));
    assert.equal(result.transcriber.modelVersion, 'drums-7');
    assert.match(result.code, /bd/);
    const [{ endpoint, input }] = gpu.runs;
    assert.deepEqual([endpoint, input.model_version], ['far-away', 'drums-7']);
    assert.ok(Math.abs(app.budget.used.day.usd - 0.001) < 1e-9, 'one second at the price of its entry');
  });
});
