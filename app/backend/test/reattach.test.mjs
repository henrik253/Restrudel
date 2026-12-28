// reattach.test.mjs — the server side of "a reload does not lose the
// conversion": a new socket claims a running job back with job.subscribe, gets
// the stage or the whole result resent, and NOTHING is counted a second time.
// A reload must cost no GPU and no budget.
//
// Hermetic: mock transcriber, fake LLM, no GPU, no network.
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { test } from 'node:test';

import { createApp } from '../src/server.mjs';
import {
  encodeJobCreate, findDataGenDir, holdAi, makeTestWav, openTab, testConfig, until,
} from './helpers.mjs';

const dataGenDir = findDataGenDir();
/** Only the tests that need a FINISHED job need the engine for validation. */
const skipDone = dataGenDir ? false : 'data_gen node_modules not installed (run npm install in data_gen/)';

async function startApp(overrides = {}) {
  const config = testConfig({
    transcriber: 'mock',
    dataGenDir,
    llm: { provider: 'fake' },
    defaultCodegen: 'llm',
    ...overrides,
  });
  const app = createApp(config);
  await new Promise((r) => app.server.listen(0, r));
  return { app, port: app.server.address().port };
}

const WORKING = new Set(['queued', 'cutting', 'transcribing', 'generating']);

test('a reload claims the running job back and is not counted as a conversion', async () => {
  // A slow mock keeps the job in a working stage while the tab "reloads".
  // Two conversions allowed: the reload may not eat the second one.
  const { app, port } = await startApp({
    mockDelayMs: 3000,
    limits: { ...testConfig({}).limits, enabled: true, conversionsPerHour: 2, conversionsPerDay: 100 },
  });
  try {
    const first = await openTab(port);
    first.ws.send(encodeJobCreate({ requestId: 'r1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const accepted = await first.inbox.next((m) => m.type === 'job.accepted');
    assert.equal(accepted.requestId, 'r1');
    const jobId = accepted.jobId;
    await first.inbox.next((m) => m.type === 'job.status' && WORKING.has(m.status));

    // the tab goes away mid-conversion, twice over
    first.close();
    for (const round of [1, 2]) {
      const reloaded = await openTab(port);
      reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId }));
      const state = await reloaded.inbox.next((m) => m.type === 'job.status' || m.type === 'job.result');
      assert.equal(state.jobId, jobId, `reload ${round} gets the same job back`);
      assert.ok(
        WORKING.has(state.status) || state.type === 'job.result' || state.status === 'done',
        `reload ${round} sees a real stage (got ${state.status ?? state.type})`,
      );
      reloaded.close();
    }
    assert.equal(app.jobManager.jobs.size, 1, 'and no second job was started anywhere');

    // The proof that nothing was counted twice: the SECOND conversion is still
    // allowed. Were a subscribe counted, the quota of 2 would be used up.
    const third = await openTab(port);
    third.ws.send(encodeJobCreate({ requestId: 'r2', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const second = await third.inbox.next((m) => m.type === 'job.accepted' || m.type === 'job.error');
    assert.equal(second.type, 'job.accepted', `the second conversion must be allowed (got ${JSON.stringify(second)})`);
    assert.notEqual(second.jobId, jobId);

    // and the one after it is refused, so the counter stands at exactly 2
    const fourth = await openTab(port);
    fourth.ws.send(encodeJobCreate({ requestId: 'r3', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const refused = await fourth.inbox.next((m) => m.type === 'job.accepted' || m.type === 'job.error');
    assert.equal(refused.type, 'job.error');
    assert.equal(refused.code, 'rate_limited');
    third.close();
    fourth.close();
  } finally {
    app.close();
  }
});

test('a reload after the conversion is finished gets the whole result back', { skip: skipDone }, async () => {
  const { app, port } = await startApp();
  try {
    const tab = await openTab(port);
    tab.ws.send(encodeJobCreate({ requestId: 'r1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const accepted = await tab.inbox.next((m) => m.type === 'job.accepted');
    const result = await tab.inbox.next((m) => m.type === 'job.result' || m.type === 'job.error');
    assert.equal(result.type, 'job.result', `expected a result, got ${JSON.stringify(result)}`);
    tab.close();

    const reloaded = await openTab(port);
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: accepted.jobId }));
    const status = await reloaded.inbox.next((m) => m.type === 'job.status');
    assert.equal(status.status, 'done');
    const resent = await reloaded.inbox.next((m) => m.type === 'job.result');
    assert.equal(resent.jobId, accepted.jobId);
    assert.equal(resent.revision, result.revision);
    assert.equal(resent.code, result.code, 'the same code, not a new conversion');
    assert.deepEqual(resent.events, result.events);
    assert.equal(app.jobManager.jobs.size, 1, 'nothing was converted again');
    reloaded.close();
  } finally {
    app.close();
  }
});

/** A finished conversion whose next rewrite fails: the AI does not answer. */
async function failedRewrite(app, tab) {
  tab.ws.send(encodeJobCreate({ requestId: 'r1', codegen: 'm2s', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
  const good = await tab.inbox.next((m) => m.type === 'job.result' || m.type === 'job.error');
  assert.equal(good.type, 'job.result', JSON.stringify(good));
  app.jobManager.llm = { complete: async () => { throw new Error('nobody is there'); } };
  tab.ws.send(JSON.stringify({ type: 'job.regenerate', requestId: 'r2', jobId: good.jobId, codegen: 'llm', bpmOverride: 200 }));
  const failure = await tab.inbox.next((m) => m.type === 'job.error');
  return { good, failure };
}

test('a rewrite that fails does not take the last good code away', async () => {
  const { app, port } = await startApp();
  try {
    const tab = await openTab(port);
    const { good, failure } = await failedRewrite(app, tab);
    assert.equal(good.revision, 1);
    assert.deepEqual([failure.revision, failure.code], [2, 'llm_failed']);
    assert.equal(tab.inbox.all.filter((m) => m.type === 'job.result').length, 1, 'this page has the code already');
    tab.close();

    // The page is loaded anew: first the code, then what went wrong.
    const reloaded = await openTab(port);
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: good.jobId }));
    await reloaded.inbox.next((m) => m.type === 'job.error');
    assert.deepEqual(reloaded.inbox.all.slice(1), [good, failure]);

    // The next one starts from the code the visitor sees, so with its tempo.
    reloaded.ws.send(JSON.stringify({ type: 'job.regenerate', requestId: 'r3', jobId: good.jobId, codegen: 'm2s' }));
    const again = await reloaded.inbox.next((m) => m.type === 'job.result' && m.revision === 3);
    assert.deepEqual([again.code, again.tempoBpm, again.meta.tempo], [good.code, good.tempoBpm, good.meta.tempo]);
    reloaded.close();
  } finally {
    await app.close();
  }
});

test('a tempo that was typed stays, until another one is typed', async () => {
  const { app, port } = await startApp();
  try {
    const tab = await openTab(port);
    const { good } = await failedRewrite(app, tab);
    let revision = 2;
    const rewrite = async (more) => {
      revision += 1;
      tab.ws.send(JSON.stringify({ type: 'job.regenerate', jobId: good.jobId, codegen: 'm2s', ...more }));
      const { tempoBpm, meta: { tempo }, code } = await tab.inbox.next((m) => (m.type === 'job.result' || m.type === 'job.error') && m.revision === revision);
      return [tempoBpm, tempo.said, tempo.fixed, tempo.heard, code.split('\n')[0]];
    };
    assert.deepEqual(await rewrite({}), [120, 120, false, 'as_said', 'setcpm(120/4)'], 'the 200 of the rewrite that failed are forgotten');
    const typed = [117.5, 117.5, true, 'typed', 'setcpm(117.5/4)'];
    assert.deepEqual(await rewrite({ bpmOverride: 117.54 }), typed);
    assert.deepEqual(await rewrite({}), typed);
    for (const nonsense of [39, 261, '90', null]) assert.deepEqual(await rewrite({ bpmOverride: nonsense }), typed, `${nonsense}`);
    const slower = [90, 90, true, 'typed', 'setcpm(90/4)'];
    assert.deepEqual(await rewrite({ bpmOverride: 90 }), slower);
    revision += 1; // this one fails
    tab.ws.send(JSON.stringify({ type: 'job.regenerate', jobId: good.jobId, codegen: 'llm', bpmOverride: 200 }));
    await tab.inbox.next((m) => m.type === 'job.error' && m.revision === revision);
    assert.deepEqual(await rewrite({}), slower, 'it was typed, also after a rewrite that failed');
    tab.close();
  } finally {
    await app.close();
  }
});

test('a page that is loaded anew during a rewrite shows the code from before', async () => {
  const { app, port } = await startApp();
  try {
    const tab = await openTab(port);
    tab.ws.send(encodeJobCreate({ requestId: 'r1', codegen: 'm2s', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const good = await tab.inbox.next((m) => m.type === 'job.result');
    const letAiAnswer = holdAi(app);
    tab.ws.send(JSON.stringify({ type: 'job.regenerate', requestId: 'r2', jobId: good.jobId, codegen: 'm2s+polish' }));
    await tab.inbox.next((m) => m.type === 'job.accepted' && m.revision === 2);
    tab.close();

    const reloaded = await openTab(port);
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: good.jobId }));
    const status = await reloaded.inbox.next((m) => m.type === 'job.status');
    assert.equal(status.status, 'generating');
    assert.deepEqual(reloaded.inbox.all[1], good);
    letAiAnswer();
    await reloaded.inbox.next((m) => m.type === 'job.result' && m.revision === 2);
    reloaded.close();
  } finally {
    await app.close();
  }
});

test('nobody listens any more: the list of listeners goes, too', async () => {
  const { app, port } = await startApp({ mockDelayMs: 200 });
  try {
    const [one, two] = [await openTab(port), await openTab(port)];
    one.ws.send(encodeJobCreate({ requestId: 'r1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const { jobId } = await one.inbox.next((m) => m.type === 'job.accepted');
    two.ws.send(JSON.stringify({ type: 'job.subscribe', jobId }));
    await two.inbox.next((m) => m.type === 'job.status');
    assert.deepEqual([...app.subscribers.keys()], [jobId]);
    one.close();
    await until('the first page to leave', () => app.subscribers.get(jobId)?.size === 1);
    two.close();
    await until('the second page to leave', () => app.subscribers.size === 0);
  } finally {
    await app.close();
  }
});

test('a job that is gone says so, so the page can offer the song again', async () => {
  const { app, port } = await startApp();
  try {
    const tab = await openTab(port);
    tab.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: 'a-job-from-yesterday' }));
    const answer = await tab.inbox.next((m) => m.type === 'job.error');
    assert.equal(answer.code, 'job_not_found');
    assert.equal(answer.jobId, 'a-job-from-yesterday');
    tab.close();
  } finally {
    app.close();
  }
});

test('ping is answered, and costs no conversion', async () => {
  const { app, port } = await startApp({
    limits: { ...testConfig({}).limits, enabled: true, conversionsPerHour: 1 },
  });
  try {
    const tab = await openTab(port);
    for (let i = 0; i < 5; i++) {
      tab.ws.send(JSON.stringify({ type: 'ping' }));
      const pong = await tab.inbox.next((m) => m.type === 'pong', { from: i });
      assert.equal(pong.type, 'pong');
    }
    assert.equal(tab.inbox.all.filter((m) => m.type === 'job.error').length, 0, 'a ping is not an error');

    tab.ws.send(encodeJobCreate({ requestId: 'r1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const accepted = await tab.inbox.next((m) => m.type === 'job.accepted' || m.type === 'job.error');
    assert.equal(accepted.type, 'job.accepted', 'the pings did not use up the conversion');
    tab.close();
  } finally {
    app.close();
  }
});

test('an upload cut off in the middle gives its slot back', async () => {
  // Four uploads may be in flight at once. A reload during an upload used to
  // hold one of those slots for ever: after four, nobody could upload at all.
  const { app, port } = await startApp();
  try {
    for (let i = 0; i < 6; i++) await abortedUpload(port, 50_000);
    // The server must still take an upload. (Without the fix this is
    // "server_busy" from the fifth attempt on.)
    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-filename': 'tiny.bin' },
      body: Buffer.alloc(16), // not audio: we only care that it was ACCEPTED for processing
    });
    const body = await res.json();
    assert.notEqual(body.code, 'server_busy', `all upload slots were leaked: ${JSON.stringify(body)}`);
    assert.ok([415, 500].includes(res.status), `expected a media complaint, got ${res.status} ${JSON.stringify(body)}`);
  } finally {
    app.close();
  }
});

/** Announce a big upload, send a few bytes, then vanish — a reload mid-upload. */
function abortedUpload(port, announcedBytes) {
  return new Promise((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(
        'POST /api/upload HTTP/1.1\r\n'
        + `Host: 127.0.0.1:${port}\r\n`
        + 'content-type: application/octet-stream\r\n'
        + `content-length: ${announcedBytes}\r\n\r\n`,
      );
      socket.write(Buffer.alloc(1024));
      setTimeout(() => {
        socket.destroy();
        setTimeout(resolve, 60); // let the server see the close
      }, 60);
    });
  });
}
