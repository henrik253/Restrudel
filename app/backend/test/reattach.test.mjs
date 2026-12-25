// reattach.test.mjs — the server side of "a reload does not lose the
// conversion": a new socket claims a running job back with job.subscribe, gets
// the stage or the whole result resent, and NOTHING is counted a second time.
// A reload must cost no GPU and no budget.
//
// Hermetic: mock transcriber, fake LLM, no GPU, no network.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { test } from 'node:test';
import WebSocket from 'ws';

import { createApp } from '../src/server.mjs';
import { encodeJobCreate, findDataGenDir, makeTestWav, testConfig } from './helpers.mjs';

const dataGenDir = findDataGenDir();
/** Only the tests that need a FINISHED job need the engine for validation. */
const skipDone = dataGenDir ? false : 'data_gen node_modules not installed (run npm install in data_gen/)';

/** Collect every frame of a socket, from before the first one can arrive. */
function attachInbox(ws) {
  const all = [];
  const waiters = new Set();
  ws.on('message', (data) => {
    all.push(JSON.parse(data.toString()));
    for (const w of [...waiters]) w();
  });
  return {
    all,
    next(pred, { timeoutMs = 20_000, from = 0 } = {}) {
      let cursor = from;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`timeout; inbox: ${JSON.stringify(all)}`));
        }, timeoutMs);
        const check = () => {
          while (cursor < all.length) {
            const msg = all[cursor++];
            if (pred(msg)) {
              clearTimeout(timer);
              waiters.delete(check);
              return resolve(msg);
            }
          }
        };
        waiters.add(check);
        check();
      });
    },
  };
}

async function startApp(overrides = {}) {
  const config = testConfig({
    transcriber: 'mock',
    dataGenDir,
    llm: { provider: 'fake' },
    defaultCodegen: 'llm', // hermetic: no python, no submodule
    ...overrides,
  });
  const app = createApp(config);
  await new Promise((r) => app.server.listen(0, r));
  return { app, port: app.server.address().port };
}

/** A browser tab: one socket, with its hello already read. */
async function openTab(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = attachInbox(ws);
  await once(ws, 'open');
  await inbox.next((m) => m.type === 'hello');
  return { ws, inbox, close: () => ws.close() };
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
