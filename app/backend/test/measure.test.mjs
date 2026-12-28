// measure.test.mjs — every step leaves a row with its numbers, the numbers are
// right, and `npm run stats` makes tables of them.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { measurer } from '../src/lib/measure.mjs';
import { runCommand } from '../src/lib/subprocess.mjs';
import { createLlmClient, fakeAnswer } from '../src/llm/client.mjs';
import { tokenCost } from '../src/llm/prices.mjs';
import { createApp } from '../src/server.mjs';
import { report } from '../src/stats.mjs';
import { readSteps } from '../src/store.mjs';
import { closeAfterEach, makeTestWav, noSqlite, tempDir, testConfig, until } from './helpers.mjs';

const CODE = '```js\ns("bd sd hh hh")\n```';
const closing = closeAfterEach();

/** A server that answers everything with what `answer(path, body)` returns. */
async function fakeServer(answer) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [status, body] = answer(req.url, Buffer.concat(chunks).toString());
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return closing({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() });
}

describe('the stopwatch', () => {
  it('writes one row and passes on what the work returns or throws', async () => {
    const rows = [];
    const measure = measurer((row) => rows.push(row));
    assert.equal(await measure('good', async (row) => { row.model = 'm'; return 7; }), 7);
    await assert.rejects(measure('bad', async () => {
      throw Object.assign(new Error('about "a grittier bass"'), { code: 'gpu_failed' });
    }), /grittier/);
    await assert.rejects(measure('refused', async () => { throw Object.assign(new Error('slow down'), { status: 529 }); }));
    await assert.rejects(measure('unknown', async () => { throw new Error('?'); }));
    assert.deepEqual(rows.map(({ step, model, error }) => [step, model, error]), [
      ['good', 'm', undefined], ['bad', undefined, 'gpu_failed'], ['refused', undefined, 'http_529'], ['unknown', undefined, 'internal'],
    ]);
    for (const row of rows) assert.ok(row.ms >= 0 && row.startedAt > 0);
    assert.ok(!JSON.stringify(rows).includes('grittier'), 'the message can quote the visitor, so it stays out');
  });
});

describe('what a call to the language model costs', () => {
  const million = { input_tokens: 1_000_000, output_tokens: 1_000_000 };

  it('is the list price, with or without a date in the name', () => {
    assert.equal(tokenCost('claude-haiku-4-5', million), 6);
    assert.equal(tokenCost('claude-haiku-4-5-20251001', { input_tokens: 2000, output_tokens: 500 }), 0.0045);
  });

  it('is not known for a model without a price, and not 0', () => {
    assert.equal(tokenCost('a-model-of-tomorrow', million), null);
    assert.equal(tokenCost(undefined, million), null);
    assert.equal(tokenCost('claude-haiku-4-5', undefined), null, 'the CLI does not count for us');
  });

  it('is not known where the list has another price', () => {
    assert.equal(tokenCost('claude-haiku-5-5', million), null, 'a long prompt costs more there');
    assert.equal(tokenCost('claude-haiku-4-5', { ...million, cache_read_input_tokens: 5 }), null);
  });

  it('the client reads model, tokens and the reason to stop from the answer, which has a limit', async () => {
    const limits = [];
    const api = await fakeServer((path, body) => [200, {
      id: 'msg', type: 'message', role: 'assistant', model: 'claude-haiku-4-5-20251001',
      stop_reason: limits.push(JSON.parse(body).max_tokens) && 'end_turn',
      content: [{ type: 'text', text: CODE }], usage: { input_tokens: 2000, output_tokens: 500 },
    }]);
    process.env.ANTHROPIC_BASE_URL = api.url;
    try {
      const { llm } = testConfig({ llm: { apiKey: 'test-key', model: 'claude-haiku-4-5' } });
      const client = createLlmClient({ llm });
      const answer = await client.complete('system', 'prompt');
      await client.complete('system', 'prompt', { maxTokens: 700 });
      assert.deepEqual(limits, [2000, 700]);
      assert.equal(answer.model, 'claude-haiku-4-5', 'the page goes on showing the name from the config');
      assert.equal(answer.ran, 'claude-haiku-4-5-20251001');
      assert.equal(answer.stopReason, 'end_turn');
      assert.equal(tokenCost(answer.ran, answer.usage), 0.0045);
    } finally {
      delete process.env.ANTHROPIC_BASE_URL;
    }
  });
});

describe('the numbers of a conversion', { skip: noSqlite }, () => {
  const EVENTS = [{ onset_s: 0, offset_s: 0.5, pitch: 40, velocity: 90, program: 38, is_drum: false }];

  async function appWithGpu(status) {
    const gpu = await fakeServer((path) => [200, path.endsWith('/run') ? { id: 'g1', status: 'IN_QUEUE' } : status]);
    const dir = tempDir();
    const app = closing(createApp(testConfig({
      dataDir: dir,
      transcriber: 'runpod',
      runpod: { apiKey: 'k', endpointId: 'e', baseUrl: gpu.url, pollIntervalMs: 5, usdPerHour: 0.72 },
      llm: { provider: 'fake' },
      logLevel: 'error',
    })));
    app.jobManager.llm = {
      complete: async (system, prompt) => ({
        text: `\`\`\`js\n${fakeAnswer(prompt)}\n\`\`\``, model: 'claude-haiku-4-5', ran: 'claude-haiku-4-5-20251001', source: 'sdk', stopReason: 'end_turn',
        usage: { input_tokens: 2000, output_tokens: 500 },
      }),
    };
    const job = app.jobManager.createJob({ wavBuffer: makeTestWav(4), codegen: 'm2s+polish' });
    return { app, dir, job };
  }

  it('one row per step, with model, tokens, GPU times and cost', async () => {
    const { app, dir, job } = await appWithGpu({
      status: 'COMPLETED',
      delayTime: 4000,
      executionTime: 6000,
      output: { events: EVENTS, tempo_bpm: 120, model_version: 'v2mix_s42-20260722', timings: { infer_s: 5.1, device: 'cuda' } },
    });
    await until('the job', () => job.finishedAt);
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    app.jobManager.regenerate(job.id, { codegen: 'm2s' });
    await until('the rewrite', () => job.finishedAt);

    const rows = readSteps(dir, 0);
    assert.deepEqual(rows.map((r) => `${r.revision} ${r.step}`), [
      '1 queue', '1 transcribe', '1 convert', '1 check', '1 llm', '1 check', '1 conversion',
      '2 convert', '2 check', '2 rewrite',
    ]);
    assert.ok(rows.every((r) => r.job === job.id && r.error === null && r.ms >= 0));

    assert.deepEqual(rows.filter((r) => r.step === 'convert').map((r) => r.stop_reason), ['as_said', 'as_said']);

    const transcribe = rows.find((r) => r.step === 'transcribe');
    assert.equal(transcribe.model, 'v2mix_s42-20260722');
    assert.equal(transcribe.gpu_delay_ms, 4000);
    assert.equal(transcribe.gpu_execution_ms, 6000);
    assert.equal(transcribe.worker, '{"infer_s":5.1}');
    assert.equal(transcribe.usd_estimate, 0.002);

    const llm = rows.find((r) => r.step === 'llm');
    assert.equal(llm.model, 'claude-haiku-4-5-20251001');
    assert.deepEqual([llm.tokens_in, llm.tokens_out, llm.stop_reason, llm.usd_estimate], [2000, 500, 'end_turn', 0.0045]);

    const whole = rows.find((r) => r.step === 'conversion');
    const parts = rows.filter((r) => r.revision === 1 && r !== whole).reduce((sum, r) => sum + r.ms, 0);
    assert.ok(whole.ms >= parts - 5, `${whole.ms} ms in all, ${parts} ms in parts`);
    assert.equal(whole.usd_estimate, null, 'no cost of its own, or it would count twice');
  });

  it('a step that fails says so with its code, and so does the whole', async () => {
    const { dir, job } = await appWithGpu({ status: 'FAILED', error: 'out of memory', delayTime: 0, executionTime: 5000 });
    await until('the job', () => job.finishedAt);
    const rows = readSteps(dir, 0);
    assert.deepEqual(rows.map((r) => [r.step, r.error]), [
      ['queue', null], ['transcribe', 'gpu_failed'], ['conversion', 'gpu_failed'],
    ]);
    assert.equal(rows[1].usd_estimate, 0.001, 'the GPU has worked for it all the same');
  });

  it('a step the visitor has cancelled is no failure, whatever the broken-off work throws', async () => {
    const { app, dir, job } = await appWithGpu({ status: 'COMPLETED', output: { events: EVENTS, tempo_bpm: 120 } });
    let asked = false;
    app.jobManager.llm = {
      complete: (system, prompt, { signal }) => new Promise((_, reject) => {
        asked = true;
        signal.addEventListener('abort', () => reject(new Error('Request was aborted.'))); // the SDK's own words, without a code
      }),
    };
    await until('the question to the language model', () => asked);
    app.jobManager.cancel(job.id);
    const rows = () => readSteps(dir, 0).filter((r) => r.error).map((r) => [r.step, r.error]);
    await until('its row', () => rows().length === 2);
    assert.deepEqual(rows().sort(), [['conversion', 'cancelled'], ['llm', 'cancelled']]);
  });
});

describe('npm run stats', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const at = Date.UTC(2026, 11, 20, 12);
  const row = (step, ms, more = {}) => ({
    step, ms, started_at: at, error: null, stop_reason: null, gpu_delay_ms: null, gpu_execution_ms: null, usd_estimate: null, ...more,
  });
  /** The cells of the line that starts with `name`. */
  const cells = (text, name) => text.split('\n').find((l) => l.trim().startsWith(name))?.trim().split(/ {2,}/);

  it('how many, median, 90th percentile, errors and cost', () => {
    const text = report([
      ...[1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 60_000].map((ms) => row('conversion', ms)),
      row('conversion', 300_000, { error: 'gpu_timeout', started_at: at + DAY }),
      row('conversion', 50, { error: 'cancelled' }),
      row('transcribe', 900, { gpu_delay_ms: 120, gpu_execution_ms: 700, usd_estimate: 0.002 }),
      row('transcribe', 400, { error: 'server_stops' }),
      row('llm', 1500, { usd_estimate: 0.0045, stop_reason: 'max_tokens' }),
      row('llm', 1500),
      row('rewrite', 2500),
      row('change', 1800),
      row('example', 1),
      row('example', 1),
    ], 7);
    assert.deepEqual(cells(text, '2026-12-20'), ['2026-12-20', '11', '0', '2', '0', '2', '$0.0065'], 'an example that was ready is no conversion');
    assert.deepEqual(cells(text, '2026-12-21'), ['2026-12-21', '1', '1', '0', '0', '0']);
    assert.deepEqual(cells(text, 'conversion'), ['conversion', '12', '1', '5.0 s', '9.0 s'], 'only the times of those that worked');
    assert.deepEqual(cells(text, 'rewrite'), ['rewrite', '1', '0', '2.5 s', '2.5 s']);
    assert.deepEqual(cells(text, 'change in words'), ['change in words', '1', '0', '1.8 s', '1.8 s']);
    assert.deepEqual(cells(text, 'transcribe'), ['transcribe', '2', '0', '900 ms', '900 ms', '$0.0020']);
    assert.deepEqual(cells(text, 'until the GPU starts'), ['until the GPU starts', '120 ms', '120 ms']);
    assert.deepEqual(cells(text, 'conversion: gpu_timeout'), ['conversion: gpu_timeout', '1']);
    assert.deepEqual(cells(text, 'llm: max_tokens'), ['llm: max_tokens', '1']);
    assert.match(text, /Cost: \$0\.0065, an estimate .* Not in it: 1 runs whose cost is not known/);
  });

  it('how the clean-ups have ended: what the last call did, and the check after it', () => {
    let id = 0;
    const [CONVERT, LLM, CHECK] = ['convert', 'llm', 'check'].map((step) => [step, {}]);
    const failed = (step, error) => [step, { error }];
    const stopped = (reason) => ['llm', { stop_reason: reason }];
    const jobs = {
      'the same': [CONVERT, CHECK, LLM, CHECK],
      'the same, but the first call has failed': [CONVERT, CHECK, failed('llm', 'http_529'), LLM, CHECK],
      corrected: [CONVERT, CHECK, LLM, failed('check', 'notes_changed'), LLM, CHECK],
      'wrong twice': [CONVERT, CHECK, LLM, failed('check', 'not_valid'), LLM, failed('check', 'notes_changed')],
      'no code in the answer': [CONVERT, CHECK, LLM, LLM],
      'broken off': [CONVERT, CHECK, LLM, failed('check', 'notes_changed'), stopped('max_tokens')],
      refused: [CONVERT, CHECK, stopped('refusal')],
      'no connection': [CONVERT, CHECK, failed('llm', 'no_connection'), failed('llm', 'no_connection')],
      // and these were none
      cancelled: [CONVERT, CHECK, failed('llm', 'cancelled')],
      'without an AI': [CONVERT, CHECK],
      'written by the AI alone, or changed in words': [LLM, CHECK, CHECK],
    };
    const text = report(Object.entries(jobs).flatMap(([job, steps]) =>
      steps.map(([step, more]) => row(step, 10, { id: ++id, job, revision: 1, ...more }))), 7);
    assert.deepEqual(text.split('\n\n').find((t) => t.startsWith('clean-up')).split('\n').map((l) => l.split(/ {2,}/)), [
      ['clean-up', 'times'],
      ['same', '2'], ['repaired', '1'], ['notes_changed', '1'], ['not_valid', '1'], ['cut_off', '1'], ['refused', '1'], ['unavailable', '1'],
    ]);
  });

  it('how often the notes knew the tempo better than what was said', () => {
    const times = { as_said: 3, corrected: 2, another_beat: 1, typed: 1 };
    const rows = Object.entries(times).flatMap(([word, n]) => Array.from({ length: n }, () => row('convert', 10, { stop_reason: word })));
    const text = report(rows, 7);
    assert.deepEqual(text.split('\n\n').find((t) => t.startsWith('tempo')).split('\n').map((l) => l.split(/ {2,}/)), [
      ['tempo', 'times'], ['as_said', '3'], ['corrected', '2'], ['another_beat', '1'], ['typed', '1'],
    ]);
    assert.doesNotMatch(report([row('convert', 10)], 7), /tempo/, 'rows from before do not say it');
  });

  it('with nothing in it', () => {
    assert.match(report([], 7), /Nothing was measured/);
  });

  const stats = (...args) => runCommand(process.execPath, [
    fileURLToPath(new URL('../src/stats.mjs', import.meta.url)), ...args,
  ]);

  it('reads next to the running server', { skip: noSqlite }, async () => {
    const dir = tempDir();
    const app = closing(createApp(testConfig({ dataDir: dir, logLevel: 'error' })));
    app.store.addStep({ job: 'j', revision: 1, step: 'conversion', startedAt: Date.now(), ms: 1234 });
    app.store.addStep({ job: 'j', revision: 1, step: 'rewrite', startedAt: Date.now() - 3 * DAY, ms: 99 });
    const { stdout } = await stats('--dir', dir, '--days', '2');
    assert.deepEqual(cells(stdout, 'conversion'), ['conversion', '1', '0', '1.2 s', '1.2 s']);
    assert.deepEqual(cells(stdout, 'rewrite'), ['rewrite', '0', '0'], 'older than the days asked for');
    app.store.addStep({ job: 'j', revision: 1, step: 'llm', startedAt: Date.now(), ms: 1 });
    assert.ok(app.store.works, 'the server writes on');
  });

  it('says where it looked when there is nothing', async () => {
    const dir = join(tempDir(), 'wrong');
    await assert.rejects(stats('--dir', dir), (e) => e.message.includes(`No numbers from ${dir}`));
  });
});
