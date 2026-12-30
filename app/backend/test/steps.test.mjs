// steps.test.mjs — the rules of the runner: the clock of a step, what may fail, how many go to the
// GPU at once, what happens while it does not answer, and the notes that come before the code.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { HOLD } from '../src/budget.mjs';
import { createApp } from '../src/server.mjs';
import { WORK } from '../src/steps.mjs';
import { closeAfterEach, encodeJobCreate, fakeRunpod, holdAi, makeTestWav, openTab, testConfig, until } from './helpers.mjs';

const closing = closeAfterEach();
const OUTPUT = {
  events: [0, 0.6, 1.2, 1.8].map((onset_s) => ({ onset_s: onset_s + 0.3, offset_s: onset_s + 0.6, pitch: 40, velocity: 90, program: 38, is_drum: false })),
  tempo_bpm: 104.2,
};

/** A server with two places at a GPU that does what the test says. */
async function start({ limits, begins = 'COMPLETED', runpod, ...overrides } = {}) {
  const gpu = closing(await fakeRunpod({ output: OUTPUT }));
  gpu.begins = begins;
  const app = closing(createApp(testConfig({
    transcriber: 'runpod',
    atOnce: 2,
    runpod: { apiKey: 'k', endpointId: 'e', baseUrl: gpu.url, pollIntervalMs: 10, requestTimeoutMs: 100, ...runpod },
    llm: { provider: 'fake' },
    defaultCodegen: 'm2s',
    dataGenDir: '/nonexistent',
    logLevel: 'error',
    limits: { usdPerVisitor: 9, ...limits },
    ...overrides,
  })));
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  const { port } = app.server.address();
  let visitors = 0;
  /** Somebody else every time, on a page of today. */
  const visitor = async ({ protocol = 2, address = `203.0.113.${visitors += 1}` } = {}) => {
    const { ws, inbox } = closing(await openTab(port, { protocol, address }));
    let requests = 0;
    const tab = {
      inbox,
      send: (msg) => ws.send(JSON.stringify(msg)),
      convert: async (options) => {
        const requestId = `r${requests += 1}`;
        ws.send(encodeJobCreate({ requestId, ...options }, makeTestWav(4)));
        return inbox.next((m) => m.requestId === requestId);
      },
      end: (revision = 1) => inbox.next((m) => ['job.result', 'job.error'].includes(m.type) && m.revision === revision),
      last: () => inbox.all.at(-1),
      kinds: () => inbox.all.slice(1).map((m) => (m.type === 'job.status' ? m.status : m.type.slice(4))),
    };
    return tab;
  };
  return { app, gpu, visitor };
}

/** Another step in the place of the one with this name, for this test. */
function swap(t, name, change) {
  const { steps } = WORK.conversion;
  const at = steps.findIndex((step) => step.name === name);
  const whole = steps[at];
  steps[at] = { ...whole, ...change };
  t.after(() => { steps[at] = whole; });
}

describe('a step', () => {
  it('that takes too long is over, whatever it does, and the next one has its place', async (t) => {
    swap(t, 'transcribe', { limitMs: 300 });
    const { app, visitor } = await start({ atOnce: 1 });
    const { transcriber } = app.jobManager;
    let told;
    app.jobManager.transcriber = { transcribe: (clip, { signal }) => { told = signal; return new Promise(() => {}); } };
    const tab = await visitor();
    await tab.convert();
    assert.equal((await tab.end()).code, 'gpu_timeout');
    assert.ok(told.aborted, 'and it was told');
    app.jobManager.transcriber = transcriber;
    const next = await visitor();
    await next.convert();
    assert.equal((await next.end()).type, 'job.result');
  });

  it('that may fail does not end the conversion', async (t) => {
    swap(t, 'sketch', { run: () => { throw new Error('no drawing today'); } });
    const { visitor } = await start();
    const tab = await visitor();
    await tab.convert();
    assert.equal((await tab.end()).type, 'job.result');
    assert.ok(!tab.kinds().includes('notes'));
  });
});

describe('a conversion that was stopped', () => {
  it('goes no step further, also when the model does not listen to that', async () => {
    const { app, visitor } = await start();
    let finish;
    let told = 0;
    app.jobManager.on('notes', () => { told += 1; });
    app.jobManager.transcriber = { transcribe: () => new Promise((resolve) => { finish = resolve; }) };
    const tab = await visitor();
    const { jobId } = await tab.convert();
    await until('the model to listen', () => finish);
    tab.send({ type: 'job.cancel', jobId });
    assert.equal((await tab.end()).code, 'cancelled');
    finish({ events: [{ onset: 0, duration: 1, pitch: 60, velocity: 90, program: 0, isDrum: false }], tempoBpm: 120 });
    await new Promise((r) => { setTimeout(r, 50); });
    assert.equal(tab.kinds().at(-1), 'error');
    assert.equal(told, 0, 'nobody has the notes drawn any more');
  });
});

describe('two places at the GPU', () => {
  it('two are listened to at the same time, and the third one reads how many are before it', async () => {
    const { gpu, visitor } = await start({ begins: 'IN_PROGRESS' });
    const tabs = [await visitor(), await visitor(), await visitor(), await visitor()];
    for (const tab of tabs) await tab.convert();
    await until('two at the GPU', () => gpu.runs.length === 2 && gpu.runs.every((run) => run.asked > 2));
    assert.equal(gpu.runs.length, 2);
    await until('their numbers', () => tabs[3].last().before === 1);
    assert.deepEqual(tabs.map((tab) => tab.last().before), [undefined, undefined, 0, 1]);
    assert.ok(tabs.slice(0, 2).every((tab) => !tab.inbox.all.some((m) => 'before' in m)), 'who does not wait reads no number');

    const again = await visitor();
    again.send({ type: 'job.subscribe', jobId: tabs[3].last().jobId });
    assert.equal((await again.inbox.next((m) => m.type === 'job.status')).before, 1, 'also after a reload');

    gpu.runs[0].status = 'COMPLETED';
    await until('the third one to have its turn', () => gpu.runs.length === 3);
    await until('the new number', () => tabs[3].last().before === 0);
    gpu.begins = 'COMPLETED';
    for (const run of gpu.runs) run.status = 'COMPLETED';
    for (const tab of tabs) assert.equal((await tab.end()).type, 'job.result');
  });

  it('who has to go to the model a second time does not read the number of the first', async () => {
    const { app, gpu, visitor } = await start({ atOnce: 1, begins: 'IN_PROGRESS' });
    const [first, second] = [await visitor(), await visitor()];
    await first.convert();
    await until('the first to be there', () => gpu.runs.length === 1);
    const { transcriber } = app.jobManager;
    let times = 0;
    app.jobManager.transcriber = {
      transcribe: (...args) => {
        times += 1;
        if (times === 1) throw Object.assign(new Error('forgotten'), { code: 'gpu_job_gone' });
        return transcriber.transcribe(...args);
      },
    };
    await second.convert();
    await until('the second to wait', () => second.last().before === 0);
    gpu.begins = 'COMPLETED';
    gpu.runs[0].status = 'COMPLETED';
    assert.equal((await second.end()).type, 'job.result');
    const queued = second.inbox.all.filter((m) => m.status === 'queued');
    assert.deepEqual(queued.map((m) => m.before), [undefined, undefined, 0, undefined]);
  });

  it('one visitor does not fill both while another one waits', async () => {
    const { gpu, visitor } = await start({ begins: 'IN_PROGRESS' });
    const many = [];
    for (let i = 0; i < 3; i += 1) many.push(await visitor({ address: '198.51.100.1' }));
    for (const tab of many) await tab.convert();
    const other = await visitor();
    await other.convert();
    await until('the line', () => many[2].last().before === 1 && other.last().before === 0);
    gpu.runs[0].status = 'COMPLETED';
    await until('the other one to have its turn', () => other.last().status === 'transcribing');
    assert.equal(many[2].last().before, 0);
  });

  it('both begin at the last cents: a third is refused, and together they stay under the limit', async () => {
    const { app, gpu, visitor } = await start({ begins: 'IN_PROGRESS', limits: { usdPerDay: 2 * HOLD.conversion } });
    const tabs = [await visitor(), await visitor(), await visitor()];
    const answers = await Promise.all(tabs.map((tab) => tab.convert()));
    assert.deepEqual(answers.map((a) => a.code ?? a.type).sort(), ['job.accepted', 'job.accepted', 'server_busy']);
    await until('both at the GPU', () => gpu.runs.length === 2);
    assert.equal(app.budget.used.day.usd, 0, 'no cent is known yet, and still nobody else gets in');
    assert.equal((await (await visitor()).convert()).code, 'server_busy');
    for (const run of gpu.runs) run.status = 'COMPLETED';
    for (const [i, tab] of tabs.entries()) if (answers[i].type === 'job.accepted') await tab.end();
    assert.ok(app.budget.used.day.usd > 0 && app.budget.used.day.usd <= 2 * HOLD.conversion);
  });

  it('with money for one, two at the same moment are one', async () => {
    const { gpu, visitor } = await start({ begins: 'IN_PROGRESS', limits: { usdPerDay: HOLD.conversion } });
    const tabs = [await visitor(), await visitor()];
    const answers = await Promise.all(tabs.map((tab) => tab.convert()));
    assert.deepEqual(answers.map((a) => a.code ?? a.type).sort(), ['job.accepted', 'server_busy']);
    await until('it at the GPU', () => gpu.runs[0]?.asked > 3);
    assert.equal(gpu.runs.length, 1);
  });
});

describe('a GPU that does not answer', () => {
  it('keeps nobody else waiting: that one goes on asking, and its place is free', async () => {
    const { app, gpu, visitor } = await start({ begins: 503, atOnce: 1 });
    const lost = await visitor();
    await lost.convert();
    await until('the snippet at the GPU', () => gpu.runs.length === 1);
    gpu.begins = 'COMPLETED';
    const next = await visitor();
    await next.convert();
    assert.equal((await next.end()).type, 'job.result', 'while the first one still waits');
    assert.equal(lost.last().status, 'transcribing');
    assert.match(lost.last().message, /not answering/);
    assert.equal(app.jobManager.activeCount, 1);
    gpu.runs[0].status = 'COMPLETED';
    assert.equal((await lost.end()).type, 'job.result', 'and it is not lost');
    assert.equal(gpu.runs.length, 2, 'nor sent twice');
  });

  it('only once is nothing: the place is still taken', async () => {
    const { gpu, visitor } = await start({ begins: 503, atOnce: 1, runpod: { pollIntervalMs: 200, requestTimeoutMs: 1000 } });
    const first = await visitor();
    await first.convert();
    await until('one lost answer', () => gpu.runs[0]?.asked === 1);
    gpu.runs[0].status = 'IN_PROGRESS';
    const next = await visitor();
    await next.convert();
    await until('the GPU to be asked again', () => gpu.runs[0].asked === 3);
    assert.equal(gpu.runs.length, 1);
    assert.equal(next.last().before, 0);
  });
});

describe('the notes', () => {
  it('come before the code, once, on the grid that the code will have', async () => {
    const { app, visitor } = await start();
    const letGo = holdAi(app);
    const tab = await visitor();
    await tab.convert({ codegen: 'm2s+polish' });
    const { type, jobId, revision, ...notes } = await tab.inbox.next((m) => m.type === 'job.notes');
    assert.equal(revision, 1);
    await tab.inbox.next((m) => m.status === 'generating');
    assert.ok(!tab.kinds().includes('result'));

    const again = await visitor();
    again.send({ type: 'job.subscribe', jobId });
    assert.deepEqual(await again.inbox.next((m) => m.type === 'job.notes'), { type, jobId, revision, ...notes }, 'also after a reload');

    letGo();
    const result = await tab.end();
    assert.equal(result.type, 'job.result', JSON.stringify(result));
    assert.deepEqual(notes, Object.fromEntries(Object.keys(notes).map((name) => [name, result[name]])));
    assert.deepEqual(Object.keys(notes), ['events', 'tempoBpm', 'offsetSec', 'stepsPerBar']);
    assert.notEqual(notes.tempoBpm, OUTPUT.tempo_bpm, 'the grid of the notes, and not what the GPU said');
    assert.equal(tab.kinds().filter((kind) => kind === 'notes').length, 1);

    const late = await visitor();
    late.send({ type: 'job.subscribe', jobId });
    await late.end();
    assert.ok(!late.kinds().includes('notes'), 'the result has them already');
  });

  it('are not sent to a page from before, which gets everything else as ever', async () => {
    const { visitor } = await start();
    const [old, today] = [await visitor({ protocol: null }), await visitor()];
    for (const tab of [old, today]) {
      await tab.convert();
      assert.equal((await tab.end()).type, 'job.result');
    }
    assert.deepEqual(old.kinds(), today.kinds().filter((kind) => kind !== 'notes'));
    assert.ok(today.kinds().includes('notes'));
    old.send({ type: 'job.subscribe', jobId: old.last().jobId });
    assert.equal(old.inbox.all[0].protocol, 2, 'the hello says what this server knows');
  });

  it('stay when the code fails, and the code can be written from them without the GPU', async (t) => {
    swap(t, 'write', { run: () => { throw Object.assign(new Error('no code today'), { code: 'codegen_failed' }); } });
    const { gpu, visitor } = await start();
    const tab = await visitor();
    const { jobId } = await tab.convert();
    assert.equal((await tab.end()).code, 'codegen_failed');
    assert.deepEqual(tab.kinds().slice(-3), ['notes', 'generating', 'error']);
    const again = await visitor();
    again.send({ type: 'job.subscribe', jobId });
    await again.end();
    assert.deepEqual(again.kinds(), ['notes', 'error']);
    tab.send({ type: 'job.regenerate', requestId: 'again', jobId });
    assert.equal((await tab.end(2)).type, 'job.result');
    assert.equal(gpu.runs.length, 1);
  });
});
