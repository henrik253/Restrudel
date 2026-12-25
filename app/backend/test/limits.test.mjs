// limits.test.mjs — how often a visitor may use what costs money, and what
// happens when too much is going on at once.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import WebSocket from 'ws';

import { RequestLimits, visitorOf } from '../src/limits.mjs';
import { createApp } from '../src/server.mjs';
import { encodeJobCreate, findDataGenDir, makeTestWav, testConfig } from './helpers.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('RequestLimits', () => {
  const rules = {
    enabled: true, conversionsPerHour: 2, conversionsPerDay: 5, regenerationsPerHour: 9, regenerationsPerDay: 9, uploadsPerHour: 9,
  };
  const start = (overrides) => {
    const clock = { now: 1_000_000_000 };
    return { clock, limits: new RequestLimits({ ...rules, ...overrides }, { now: () => clock.now }) };
  };

  it('allows so many per hour and says how long to wait', () => {
    const { clock, limits } = start();
    assert.equal(limits.use('convert', 'a'), null);
    clock.now += 20 * MINUTE;
    assert.equal(limits.use('convert', 'a'), null);
    const refusal = limits.use('convert', 'a');
    assert.equal(refusal.code, 'rate_limited');
    assert.equal(refusal.retryAfterSec, 40 * 60);
    assert.match(refusal.message, /in 40 minutes/);
    assert.equal(limits.use('convert', 'b'), null, 'another visitor is not affected');
    assert.equal(limits.use('upload', 'a'), null, 'neither is another kind of request');

    clock.now += 40 * MINUTE + 1; // the first one is now an hour old, the second is not
    assert.equal(limits.use('convert', 'a'), null);
    assert.equal(limits.use('convert', 'a').code, 'rate_limited');
  });

  it('has one budget per day for everybody together', () => {
    const { clock, limits } = start();
    for (const visitor of ['a', 'b', 'c', 'd', 'e']) assert.equal(limits.use('convert', visitor), null);
    const refusal = limits.use('convert', 'f');
    assert.match(refusal.message, /for today.*24 hours/);
    clock.now += 24 * HOUR + 1;
    assert.equal(limits.use('convert', 'f'), null);
  });

  it('does not count what it refused', () => {
    const { limits } = start();
    for (let i = 0; i < 10; i++) limits.use('convert', 'a'); // 2 allowed, 8 refused
    for (const visitor of ['b', 'c', 'd']) assert.equal(limits.use('convert', visitor), null);
    assert.equal(limits.use('convert', 'e').code, 'rate_limited');
  });

  it('can close the demo with 0 and open it with enabled: false', () => {
    assert.equal(start({ conversionsPerDay: 0 }).limits.use('convert', 'a').code, 'rate_limited');
    const { limits } = start({ enabled: false });
    for (let i = 0; i < 50; i++) assert.equal(limits.use('convert', 'a'), null);
  });
});

describe('visitorOf', () => {
  const visitor = (remoteAddress, forwarded) => visitorOf({
    socket: { remoteAddress },
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  });

  it('believes the proxy on this machine, and only its own entry', () => {
    assert.equal(visitor('127.0.0.1', '203.0.113.7'), '203.0.113.7');
    assert.equal(visitor('::ffff:127.0.0.1', '203.0.113.7'), '203.0.113.7');
    assert.equal(visitor('::1', '10.0.0.1, 203.0.113.7'), '203.0.113.7', 'the visitor can only add entries in front');
  });

  it('does not believe a visitor who connects directly', () => {
    assert.equal(visitor('198.51.100.9', '203.0.113.7'), '198.51.100.9');
    assert.equal(visitor('::ffff:198.51.100.9', '203.0.113.7'), '198.51.100.9');
  });

  it('treats an IPv6 network as one visitor', () => {
    const net = '2001:db8:0:1::/64';
    assert.equal(visitor('127.0.0.1', '2001:db8:0:1:aaaa:bbbb:cccc:dddd'), net);
    assert.equal(visitor('127.0.0.1', '2001:0DB8:0000:0001::5'), net);
    assert.notEqual(visitor('127.0.0.1', '2001:db8:0:2::5'), net);
  });

  it('counts everybody as one when the proxy names nobody', () => {
    assert.equal(visitor('127.0.0.1'), visitor('127.0.0.1', ''));
  });
});

// ------------------------------------------------------------ over the wire ---

async function startApp({ limits = {}, transcribe, ...overrides } = {}) {
  const config = testConfig({
    logLevel: 'error', transcriber: 'mock', dataGenDir: findDataGenDir(), llm: { provider: 'fake' }, defaultCodegen: 'llm', limits, ...overrides,
  });
  const app = createApp(config);
  if (transcribe) app.jobManager.transcriber = { name: 'test', transcribe };
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { app, port: app.server.address().port };
}

/** A visitor as Caddy would announce them. */
async function connect(port, address) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'x-forwarded-for': address } });
  const inbox = [];
  ws.on('message', (d) => inbox.push(JSON.parse(d.toString())));
  await once(ws, 'open');
  let n = 0;
  return {
    ws,
    /** Send a request and return the direct answer to it. */
    async ask(send) {
      const requestId = `r${++n}`;
      send(requestId);
      for (let i = 0; i < 300; i++) {
        const answer = inbox.find((m) => m.requestId === requestId);
        if (answer) return answer;
        await sleep(10);
      }
      throw new Error(`no answer; inbox: ${JSON.stringify(inbox)}`);
    },
    convert() { return this.ask((requestId) => ws.send(encodeJobCreate({ requestId }, makeTestWav(4)))); },
    regenerate(jobId) { return this.ask((requestId) => ws.send(JSON.stringify({ type: 'job.regenerate', requestId, jobId }))); },
    async done(jobId, revision = 1) {
      for (let i = 0; i < 1500; i++) {
        const end = inbox.find((m) => m.jobId === jobId && m.revision === revision && (m.type === 'job.result' || m.type === 'job.error'));
        if (end) return end;
        await sleep(20);
      }
      throw new Error(`job did not end; inbox: ${JSON.stringify(inbox)}`);
    },
    statuses: (revision) => inbox.filter((m) => m.type === 'job.status' && m.revision === revision).map((m) => m.status),
  };
}

const forever = () => new Promise(() => {}); // a transcription that is still running
const instantly = async () => ({ events: [{ onset: 0, duration: 0.1, pitch: 36, velocity: 100, channel: 'drums' }], tempoBpm: 120 });

describe('conversions over the wire', () => {
  it('are limited per visitor', async () => {
    const { app, port } = await startApp({ limits: { conversionsPerHour: 1 }, transcribe: forever });
    try {
      const first = await connect(port, '203.0.113.1');
      assert.equal((await first.convert()).type, 'job.accepted');
      const again = await connect(port, '203.0.113.1'); // a new connection is still the same visitor
      const refused = await again.convert();
      assert.equal(refused.type, 'job.error');
      assert.equal(refused.code, 'rate_limited');
      const other = await connect(port, '203.0.113.2');
      assert.equal((await other.convert()).type, 'job.accepted');
    } finally {
      app.close();
    }
  });

  it('are limited in how many run at once', async () => {
    const { app, port } = await startApp({ limits: { runningJobsPerVisitor: 2, runningJobs: 3 }, transcribe: forever });
    try {
      const convert = async (address) => (await connect(port, address)).convert();
      assert.equal((await convert('203.0.113.1')).type, 'job.accepted');
      assert.equal((await convert('203.0.113.1')).type, 'job.accepted');
      assert.equal((await convert('203.0.113.1')).code, 'job_busy');
      assert.equal((await convert('203.0.113.2')).type, 'job.accepted');
      assert.equal((await convert('203.0.113.3')).code, 'server_busy');
    } finally {
      app.close();
    }
  });

  it('regenerate one after the other, visibly, and within the limit', {
    skip: findDataGenDir() ? false : 'data_gen node_modules not installed (run npm install in data_gen/)',
  }, async () => {
    const { app, port } = await startApp({ limits: { regenerationsPerHour: 2 }, transcribe: instantly });
    try {
      const visitor = await connect(port, '203.0.113.1');
      const { jobId } = await visitor.convert();
      await visitor.done(jobId, 1);

      const accepted = await visitor.regenerate(jobId);
      assert.equal(accepted.status, 'generating', 'the page shows that something is happening');
      assert.equal((await visitor.regenerate(jobId)).code, 'job_busy', 'not twice at the same time');
      await visitor.done(jobId, 2);
      assert.ok(visitor.statuses(2).includes('generating'));

      assert.equal((await visitor.regenerate(jobId)).code, 'rate_limited');
    } finally {
      app.close();
    }
  });
});

describe('uploads', () => {
  const upload = (port, address, body = 'not audio') => fetch(`http://127.0.0.1:${port}/api/upload`, {
    method: 'POST', headers: { 'x-forwarded-for': address }, body,
  });

  it('are limited per visitor, with a Retry-After', async () => {
    const { app, port } = await startApp({ limits: { uploadsPerHour: 1 } });
    try {
      assert.equal((await upload(port, '203.0.113.1')).status, 415, 'accepted, but it is no audio');
      const refused = await upload(port, '203.0.113.1');
      assert.equal(refused.status, 429);
      assert.ok(Number(refused.headers.get('retry-after')) > 3500);
      assert.equal((await refused.json()).code, 'rate_limited');
      assert.equal((await upload(port, '203.0.113.2')).status, 415);
    } finally {
      app.close();
    }
  });

  it('are refused when the disk quota is used up', async () => {
    const { app, port } = await startApp({ limits: { storedUploadBytes: 1000 } });
    try {
      const refused = await upload(port, '203.0.113.1', 'x'.repeat(1001));
      assert.equal(refused.status, 503);
      assert.equal((await refused.json()).code, 'server_busy');
    } finally {
      app.close();
    }
  });

  it('are limited in how many arrive at once, and a broken one makes room again', async () => {
    const { app, port } = await startApp({ limits: { parallelUploads: 1 } });
    try {
      const slow = request({ port, host: '127.0.0.1', method: 'POST', path: '/api/upload', headers: { 'content-length': 5000 } });
      slow.on('error', () => {});
      slow.write('the beginning');
      await sleep(100);
      assert.equal((await upload(port, '203.0.113.1')).status, 503);
      slow.destroy();
      await sleep(100);
      assert.equal((await upload(port, '203.0.113.1')).status, 415);
    } finally {
      app.close();
    }
  });
});
