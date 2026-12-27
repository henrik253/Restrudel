// budget.test.mjs — the limit in dollars. First its rules, on a clock of their own.
// Then the whole server: what is refused and what is not, that a refusal costs
// nothing, what running jobs hold, and that a restart forgets none of it.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import WebSocket from 'ws';

import { Budget, chargeOf, HOLD, inDollars } from '../src/budget.mjs';
import { loadConfig } from '../src/config.mjs';
import { USUAL } from '../src/examples.mjs';
import { createApp } from '../src/server.mjs';
import { spending } from '../src/stats.mjs';
import { openStore, readSteps } from '../src/store.mjs';
import {
  closeAfterEach, encodeJobCreate, fakeM2S, makeTestWav, noSqlite, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const closing = closeAfterEach();

/** A sum of cents is never quite the number one expects. */
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what ?? 'sum'}: ${actual}, not ${expected}`);

describe('the limit in dollars', () => {
  function start(overrides) {
    const clock = { now: 1_800_000_000_000 };
    const budget = new Budget(
      { enabled: true, usdPerDay: 1, usdPerMonth: 10, usdPerVisitor: 0.25, ...overrides },
      { usdPerHour: 0.72, now: () => clock.now },
    );
    let n = 0;
    return {
      clock,
      budget,
      /** A job that has cost so much, all of it now. */
      pay: (visitor, usd) => budget.spend(`job ${n += 1}`, visitor, { step: 'llm', startedAt: clock.now, ms: 0, usd }),
    };
  }

  it('refuses everybody when the day is used up, says until when, and works again then', () => {
    const { clock, budget, pay } = start();
    for (const visitor of ['a', 'b', 'c', 'd']) {
      pay(visitor, 0.24);
      clock.now += HOUR;
    }
    // 96 cents are gone, and a conversion can cost 4.
    assert.equal(budget.refusal('e', HOLD.conversion), null, 'exactly the last money of the day');
    pay('e', 0.01);
    assert.equal(budget.state, 'day');
    const refusal = budget.refusal('f', HOLD.conversion);
    assert.equal(refusal.code, 'budget_used');
    assert.equal(refusal.message, 'This free demo has used its money for today. New conversions work again in about 20 hours.');
    assert.equal(refusal.retryAfterSec, 20 * 3600, 'then the first 24 cents are a day old');

    clock.now += 20 * HOUR - 1;
    assert.equal(budget.refusal('f', HOLD.conversion).code, 'budget_used', 'not a moment earlier');
    clock.now += 1;
    assert.equal(budget.refusal('f', HOLD.conversion), null);
    assert.equal(budget.state, 'ok');
  });

  it('waits for as much of the old spending as the next job needs, not only for the oldest cent', () => {
    const { clock, budget, pay } = start({ usdPerVisitor: 9 });
    for (const usd of [0.01, 0.01, 0.97]) {
      pay('a', usd);
      clock.now += HOUR;
    }
    assert.equal(budget.refusal('a', HOLD.rewrite).retryAfterSec, 21 * 3600);
    assert.equal(budget.refusal('a', HOLD.conversion).retryAfterSec, 23 * 3600, 'the two cents are not enough');
  });

  it('is a window that moves along: midnight brings no new money', () => {
    const { clock, budget, pay } = start();
    clock.now = Date.UTC(2026, 11, 24, 23, 50);
    pay('a', 1);
    clock.now = Date.UTC(2026, 11, 25, 0, 10);
    assert.equal(budget.refusal('b', HOLD.conversion).code, 'budget_used');
  });

  it('has a limit for 30 days that holds while every single day is fine', () => {
    const { clock, budget, pay } = start({ usdPerMonth: 2 });
    for (let day = 0; day < 4; day += 1) {
      pay(`visitor ${day}`, 0.49);
      clock.now += DAY;
    }
    assert.equal(budget.refusal('a', HOLD.conversion), null);
    pay('a', 0.01);
    const refusal = budget.refusal('b', HOLD.conversion);
    assert.equal(refusal.message, 'This free demo has used its money for this month. New conversions work again in about 26 days.');
    assert.equal(refusal.retryAfterSec, 26 * 24 * 3600);
    assert.equal(budget.state, 'month');
    clock.now += 26 * DAY;
    assert.equal(budget.refusal('b', HOLD.conversion), null);
  });

  it('has a share for each visitor, so that nobody uses up a day alone', () => {
    const { clock, budget, pay } = start();
    pay('a', 0.22);
    const refusal = budget.refusal('a', HOLD.conversion);
    assert.equal(refusal.code, 'budget_used');
    assert.equal(refusal.message, 'You have used your share of this free demo for today. New conversions work again in about 24 hours.');
    assert.equal(budget.refusal('b', HOLD.conversion), null, 'another visitor goes on');
    assert.equal(budget.state, 'ok');
    clock.now += DAY;
    assert.equal(budget.refusal('a', HOLD.conversion), null);
  });

  it('names the limit that lasts longest when more than one is in the way', () => {
    const { clock, budget, pay } = start({ usdPerMonth: 2 });
    pay('c', 0.7);
    clock.now += 3 * DAY;
    pay('b', 0.9);
    clock.now += 5 * HOUR;
    pay('a', 0.24);
    assert.match(budget.refusal('b', HOLD.conversion).message, /its money for today.* 19 hours/);
    assert.match(budget.refusal('a', HOLD.conversion).message, /your share.* 24 hours/, 'the day has room before that');
    pay('b', 0.2);
    assert.match(budget.refusal('a', HOLD.conversion).message, /for this month.* 27 days/);
  });

  it('asking changes nothing', () => {
    const { budget } = start();
    for (let i = 0; i < 100; i += 1) assert.equal(budget.refusal('a', HOLD.conversion), null);
    assert.equal(budget.used.day.usd, 0);
  });

  it('counts what running jobs hold: refused before any cost is known', () => {
    const { clock, budget } = start({ usdPerDay: 0.1, usdPerVisitor: 0.1 });
    for (const visitor of ['a', 'b']) {
      assert.equal(budget.refusal(visitor, HOLD.conversion), null);
      budget.hold(`job of ${visitor}`, visitor, HOLD.conversion);
    }
    // Nothing is spent yet, so nobody is told that the money is gone.
    assert.deepEqual(budget.refusal('c', HOLD.conversion), {
      code: 'server_busy', message: 'Many conversions are running right now. Try again in a minute.', retryAfterSec: 60,
    });
    assert.equal(budget.state, 'ok');
    // One was cheap, the other never got as far as the GPU: the rest is free again.
    budget.spend('job of a', 'a', { step: 'transcribe', startedAt: clock.now, ms: 0, usd: 0.01 });
    budget.release('job of a');
    assert.equal(budget.refusal('c', HOLD.conversion), null);
    budget.release('job of b');
    near(budget.used.day.usd, 0.01);
  });

  it('counts the larger of the two, what a running job holds or what it has cost', () => {
    const { budget, clock } = start({ usdPerDay: 0.2, usdPerVisitor: 0.2 });
    const spend = (usd) => budget.spend('job', 'a', { step: 'transcribe', startedAt: clock.now, ms: 0, usd });
    const free = () => [0.2, 0.18, 0.16, 0.15, 0.1, 0.05].find((usd) => budget.refusal('b', usd) === null);
    assert.equal(free(), 0.2);
    budget.hold('job', 'a', 0.04);
    assert.equal(free(), 0.16);
    spend(0.03);
    assert.equal(free(), 0.16, 'it is part of what is held');
    spend(0.02);
    assert.equal(free(), 0.15, 'and what is above that counts too');
    budget.release('job');
    assert.equal(free(), 0.15);
  });

  it('a visitor whose own running jobs are in the way reads that', () => {
    const { budget, pay } = start();
    pay('a', 0.15);
    for (const job of ['one', 'two']) budget.hold(job, 'a', HOLD.conversion);
    const refusal = budget.refusal('a', HOLD.conversion);
    assert.equal(refusal.code, 'server_busy');
    assert.equal(refusal.message, 'Your other conversions are still running. Try again in a minute.');
    assert.equal(budget.refusal('b', HOLD.conversion), null);
  });

  it('what is held may be spent, so it is in the time that is named', () => {
    const { clock, budget, pay } = start({ usdPerVisitor: 9 });
    pay('a', 0.03);
    clock.now += HOUR;
    pay('a', 0.95);
    assert.equal(budget.refusal('b', HOLD.conversion).retryAfterSec, 23 * 3600);
    budget.hold('job', 'a', HOLD.conversion);
    assert.equal(budget.refusal('b', HOLD.conversion).retryAfterSec, 24 * 3600);
  });

  it('says something else about code on the sheet, and about an example that is not ready', () => {
    const { budget, pay } = start();
    pay('a', 1);
    assert.equal(budget.refusal('b', HOLD.rewrite, 'code').message,
      'This free demo has used its money for today. The AI can change your code again in about 24 hours.');
    assert.equal(budget.refusal('b', HOLD.conversion, 'example').message,
      'This free demo has used its money for today. This example is not ready yet. Try it again in about 24 hours.');
  });

  it('0 is a switch: nothing that costs money, and no promise when', () => {
    for (const off of [{ usdPerDay: 0 }, { usdPerMonth: 0 }, { usdPerVisitor: 0 }, { usdPerDay: 0.039 }]) {
      const { budget } = start(off);
      const refusal = budget.refusal('a', HOLD.conversion);
      assert.deepEqual(refusal, {
        code: 'budget_used', message: 'This free demo is paused: nothing new can be converted at the moment.',
      }, JSON.stringify(off));
      for (const about of ['code', 'example']) assert.match(budget.refusal('a', HOLD.conversion, about).message, /^This free demo is paused.*\.$/);
      assert.equal(budget.refusal('a', 0), null, 'what costs nothing goes on');
    }
    assert.equal(start({ usdPerDay: 0 }).budget.state, 'day');
    assert.equal(start({ usdPerMonth: 0 }).budget.state, 'month');
  });

  it('what costs nothing is not refused when the money is gone', () => {
    const { budget, pay } = start();
    pay('a', 5);
    assert.equal(budget.refusal('a', 0, 'code'), null);
  });

  it('a program of our own has no share, but the other limits hold for it', () => {
    const { budget, pay } = start();
    pay(null, 0.5);
    assert.equal(budget.refusal(null, HOLD.conversion), null);
    assert.equal(budget.refusal('a', HOLD.conversion), null, 'and it takes nobody\'s share');
    pay(null, 0.5);
    assert.equal(budget.refusal(null, HOLD.conversion).code, 'budget_used');
  });

  it('LIMITS=off: no limit at all, but the sums are known', () => {
    const { budget, pay } = start({ enabled: false });
    pay('a', 500);
    assert.equal(budget.refusal('a', HOLD.conversion), null);
    assert.equal(budget.state, 'off');
    assert.equal(inDollars(budget.used), '$500.00 in the last 24 hours, $500.00 in the last 30 days (LIMITS=off: no limit)');
  });

  it('many small sums make the whole one', () => {
    const { budget, pay } = start({ usdPerVisitor: 9 });
    for (let i = 0; i < 24; i += 1) pay('a', 0.04);
    assert.notEqual(budget.used.day.usd, 0.96, 'this is why the comparison has to be generous');
    assert.equal(budget.refusal('a', HOLD.conversion), null);
    pay('a', 0.04);
    assert.equal(budget.refusal('a', 0.001).code, 'budget_used');
  });

  it('forgets after a day whose money it was, and after 30 days the rest', () => {
    const { clock, budget, pay } = start();
    pay('203.0.113.9', 0.1);
    clock.now += DAY - 1;
    budget.sweep();
    assert.equal(budget.spent[0].visitor, '203.0.113.9', 'it still counts for this visitor');
    clock.now += 1;
    pay('198.51.100.7', 0.1);
    budget.sweep();
    assert.deepEqual(budget.spent.map((s) => s.visitor), [null, '198.51.100.7']);
    near(budget.used.month.usd, 0.2);
    clock.now += 29 * DAY;
    budget.sweep();
    assert.equal(budget.spent.length, 1);
  });

  it('begins after a start with what was spent before, in the order of time', () => {
    const { clock, budget } = start();
    const row = (hoursAgo, usd) => ({ step: 'llm', startedAt: clock.now - hoursAgo * HOUR - 1000, ms: 1000, error: null, usd });
    budget.resume([row(20, 0.5), row(40, 0.7), row(10, 0.48), row(1, 0)]);
    near(budget.used.day.usd, 0.98);
    near(budget.used.month.usd, 1.68);
    assert.equal(budget.refusal('a', HOLD.conversion).retryAfterSec, 4 * 3600);
  });

  it('is said in whole cents', () => {
    const { budget, pay } = start({ usdPerDay: 1.5 });
    pay('a', 0.1234);
    assert.equal(inDollars(budget.used), '$0.12 of $1.50 in the last 24 hours, $0.12 of $10 in the last 30 days');
  });
});

describe('what a step counts', () => {
  const charge = (row) => chargeOf({ ms: 100_000, error: null, usd: null, ...row }, 0.72);

  it('is its cost, as soon as that is known', () => {
    for (const step of ['transcribe', 'llm']) {
      assert.equal(charge({ step, usd: 0.0045 }), 0.0045);
      assert.equal(charge({ step, usd: 0 }), 0, 'a stand-in, or no GPU ever had it');
      assert.equal(charge({ step, usd: 0.0045, error: 'gpu_failed' }), 0.0045, 'it has worked for it all the same');
    }
  });

  it('is the time we waited for the GPU when nobody knows better', () => {
    near(charge({ step: 'transcribe' }), 0.02, '100 seconds at $0.72 an hour');
    for (const error of ['gpu_timeout', 'gpu_failed', 'cancelled', 'transcriber_unavailable']) near(charge({ step: 'transcribe', error }), 0.02, error);
    assert.equal(charge({ step: 'transcribe', error: 'server_stops' }), 0, 'the next server gets the price of the whole run');
  });

  it('is the most a call to the language model can be, unless it was refused', () => {
    const most = charge({ step: 'llm' });
    assert.ok(most >= 0.02 && most <= HOLD.change('x'.repeat(20_000)), `${most}`);
    for (const error of ['cancelled', 'internal', 'server_stops', 'ETIMEDOUT']) assert.equal(charge({ step: 'llm', error }), most, error);
    for (const error of ['http_400', 'http_429', 'http_529']) assert.equal(charge({ step: 'llm', error }), 0, error);
  });

  it('is nothing for our own work', () => {
    for (const step of ['cut', 'queue', 'convert', 'check', 'conversion', 'rewrite', 'change', 'example']) assert.equal(charge({ step }), 0, step);
  });
});

describe('the settings', () => {
  it('have defaults, and a visitor has a quarter of the day', () => {
    const { usdPerDay, usdPerMonth, usdPerVisitor } = loadConfig({}).limits;
    assert.deepEqual([usdPerDay, usdPerMonth, usdPerVisitor], [1, 10, 0.25]);
    const share = (env) => loadConfig(env).limits.usdPerVisitor;
    assert.equal(share({ LIMIT_USD_PER_DAY: '4' }), 1);
    assert.equal(share({ LIMIT_USD_PER_DAY: '4', LIMIT_USD_PER_VISITOR: '0.5' }), 0.5);
    assert.equal(share({ LIMIT_USD_PER_DAY: '0.1' }), HOLD.conversion, 'or nobody could convert anything on a small day');
  });

  it('may have a remark behind them, and an empty one is none', () => {
    const { limits, runpod } = loadConfig({ LIMIT_USD_PER_DAY: ' 0.5  # until the new year', LIMIT_USD_PER_MONTH: '', GPU_USD_PER_HOUR: '# later' });
    assert.deepEqual([limits.usdPerDay, limits.usdPerMonth, runpod.usdPerHour], [0.5, 10, 0.75]);
  });

  it('that are no number from 0 on are named, and nothing starts with them', () => {
    const settings = [
      'LIMIT_USD_PER_DAY', 'LIMIT_USD_PER_MONTH', 'LIMIT_USD_PER_VISITOR', 'GPU_USD_PER_HOUR', 'KEEP_NUMBERS_DAYS',
      'LIMIT_CONVERSIONS_PER_HOUR', 'LIMIT_CONVERSIONS_PER_DAY', 'LIMIT_REGENERATIONS_PER_HOUR', 'LIMIT_REGENERATIONS_PER_DAY',
      'LIMIT_UPLOADS_PER_HOUR', 'LIMIT_EXAMPLES_PER_HOUR',
    ];
    for (const name of settings) {
      for (const value of ['one', '1,50', '$1', '-1', 'NaN', 'Infinity', '1 2']) {
        assert.throws(() => loadConfig({ [name]: value }), (e) => {
          assert.ok(e.message.startsWith(`${name}=${value} `), e.message);
          return true;
        }, `${name}=${value}`);
      }
    }
  });

  it('that are wrong end every program with one sentence', async () => {
    for (const program of ['server', 'stats', 'prepare']) {
      const child = spawn(process.execPath, [fileURLToPath(new URL(`../src/${program}.mjs`, import.meta.url))], {
        env: { PATH: process.env.PATH, PORT: '0', LIMIT_USD_PER_DAY: 'one dollar' },
      });
      let said = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { said += data; });
      const [code] = await once(child, 'close');
      assert.equal(code, 1, program);
      assert.equal(said, 'LIMIT_USD_PER_DAY=one dollar cannot be used. It has to be a number from 0 on, like 5 or 0.25, without a unit.\n', program);
    }
  });

  it('keep the numbers for as long as the limit for a month needs them', () => {
    const days = (env) => loadConfig(env).numbersTtlMs / DAY;
    assert.deepEqual([days({}), days({ KEEP_NUMBERS_DAYS: '7' }), days({ KEEP_NUMBERS_DAYS: '40' })], [90, 31, 40]);
  });
});

// ------------------------------------------------------------ the whole server ---

const SONG = { id: 'my-song', title: 'My Song', by: 'Me', file: 'my-song.wav', seconds: 12, part: [1, 6], credit: 'me' };
const CODE = 's("bd sd hh hh")';
const EVENTS = [{ onset: 0, duration: 0.1, pitch: 36, velocity: 100, channel: 'drums' }];
/** 2000 tokens in and 500 out: $0.0045 with the usual model. */
const ANSWER = { text: `\`\`\`js\n${CODE}\n\`\`\``, model: 'm', ran: 'claude-haiku-4-5', source: 'sdk', usage: { input_tokens: 2000, output_tokens: 500 } };
const CONVERSION_USD = 0.0145; // 1 cent for the GPU below, and one question to the language model

/** A folder with a list of examples and their recordings, as the page has it. */
function listOf(...songs) {
  const dir = tempDir();
  const list = join(dir, 'examples.json');
  writeFileSync(list, JSON.stringify(songs));
  for (const { file, seconds } of songs) writeFileSync(join(dir, file), makeTestWav(seconds));
  return { list, dir };
}

/** A server whose GPU and language model are stand-ins with a price. They count how often they are asked. */
async function startApp({ limits, examples = listOf(SONG), ...overrides } = {}) {
  const app = createApp(testConfig({
    examples,
    dataDir: null,
    transcriber: 'mock',
    ...fakeM2S(),
    dataGenDir: '/nonexistent', // no engine to check the code with: nothing here is about the code
    logLevel: 'error',
    limits: { usdPerVisitor: 9, ...limits },
    ...overrides,
  }));
  let closed = null;
  const stop = () => (closed ??= app.close());
  closing({ close: stop });
  const asked = { gpu: 0, llm: 0 };
  /** What the two do. A test can put something else in here. */
  const does = {
    gpu: async ({ onNumbers }) => {
      onNumbers({ usd: 0.01 });
      return { events: EVENTS, tempoBpm: 120 };
    },
    llm: async () => ANSWER,
  };
  app.jobManager.transcriber = { name: 'test', transcribe: (wav, options) => { asked.gpu += 1; return does.gpu(options); } };
  app.jobManager.llm = { complete: (system, prompt, options) => { asked.llm += 1; return does.llm(options); } };
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  const { port } = app.server.address();
  return {
    app,
    asked,
    does,
    examples,
    stop,
    port,
    /** So much time goes by. */
    later(ms) {
      app.budget.now = app.limits.now = () => Date.now() + ms;
    },
    /** As if somebody had converted the example before. */
    prepare: () => app.examples.keep({
      revision: 1,
      answerKey: app.examples.keys[0],
      source: { uploadId: 'example:my-song' },
      finishedAt: 1,
      codegen: USUAL.codegen,
      events: EVENTS,
      transcriberMeta: null,
      tempoBpm: 120,
      timings: {},
      result: { revision: 1, code: CODE, codegen: USUAL.codegen, tempoBpm: 120 },
    }),
    health: async (headers = { 'x-forwarded-for': '203.0.113.9' }) => (await fetch(`http://127.0.0.1:${port}/healthz`, { headers })).json(),
    spent: () => app.budget.used.day.usd,
  };
}

let requests = 0;

/** A visitor's tab. Through Caddy, as on the real server: that is what the address in the header means. */
async function visitor(port, address = '203.0.113.9') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'x-forwarded-for': address } });
  closing({ close: () => ws.terminate() });
  const all = [];
  ws.on('message', (data) => all.push(JSON.parse(data.toString())));
  await once(ws, 'open');
  /** Send it and wait for the direct answer: accepted, or refused. */
  async function ask(message) {
    const requestId = `r${requests += 1}`;
    ws.send(message.wav ? encodeJobCreate({ requestId, ...message.header }, message.wav) : JSON.stringify({ requestId, ...message }));
    await until('an answer', () => all.some((m) => m.requestId === requestId));
    return all.find((m) => m.requestId === requestId);
  }
  const tab = {
    ws,
    all,
    /** A song of one's own, cut by the browser. */
    convert: (header) => ask({ wav: makeTestWav(4), header }),
    /** The example as the page sends it when nobody changes anything. */
    open: (more = {}) => ask({
      type: 'job.create', prompt: '', ...USUAL, uploadId: 'example:my-song', snippet: { selStartSec: 1, selEndSec: 6 }, ...more,
    }),
    rewrite: (jobId, more = {}) => ask({ type: 'job.regenerate', jobId, ...more }),
    cancel: (jobId) => ws.send(JSON.stringify({ type: 'job.cancel', jobId })),
    /** Wait until a job is over: its result or its error. */
    async end({ jobId, revision }) {
      const isIt = (m) => m.jobId === jobId && m.revision === revision && (m.type === 'job.result' || (m.type === 'job.error' && !m.requestId));
      await until(`the end of ${jobId}`, () => all.some(isIt));
      return all.find(isIt);
    },
    /** Convert and wait for the end. */
    async whole(header) {
      const accepted = await tab.convert(header);
      assert.equal(accepted.type, 'job.accepted', JSON.stringify(accepted));
      return tab.end(accepted);
    },
  };
  return tab;
}

const refused = (answer, code = 'budget_used') => {
  assert.deepEqual([answer.type, answer.code], ['job.error', code], JSON.stringify(answer));
  return answer.message;
};
const accepted = (answer) => {
  assert.equal(answer.type, 'job.accepted', JSON.stringify(answer));
  return answer;
};

describe('a server with a limit in dollars', () => {
  it('counts what GPU and language model have cost, and refuses when that is too much, until enough is old', async () => {
    const server = await startApp({ limits: { usdPerDay: 0.06 } });
    const tab = await visitor(server.port);
    for (let i = 1; i <= 2; i += 1) {
      assert.equal((await tab.whole()).type, 'job.result');
      near(server.spent(), i * CONVERSION_USD);
    }
    const message = refused(await tab.convert());
    assert.match(message, /^This free demo has used its money for today\. New conversions work again in about 24 hours\.$/);
    assert.equal((await server.health()).budget, 'day');
    const other = await visitor(server.port, '198.51.100.7');
    refused(await other.convert());
    server.later(DAY);
    assert.equal((await tab.whole()).type, 'job.result');
  });

  it('a refusal costs nothing: no job, no use, no question to GPU or language model', async () => {
    const server = await startApp({ limits: { usdPerDay: 0, conversionsPerHour: 1, regenerationsPerHour: 1 } });
    const { app, asked } = server;
    server.prepare();
    const tab = await visitor(server.port);
    const example = accepted(await tab.open());
    const jobs = app.jobManager.jobs.size;
    for (let i = 0; i < 3; i += 1) {
      refused(await tab.convert());
      refused(await tab.rewrite(example.jobId));
    }
    assert.equal(app.jobManager.jobs.size, jobs);
    assert.deepEqual(asked, { gpu: 0, llm: 0 });
    // The only one of this hour is still there, and it is one.
    app.budget.rules.day.max = 1;
    await tab.whole();
    refused(await tab.convert(), 'rate_limited');
    await tab.end(accepted(await tab.rewrite(example.jobId)));
    refused(await tab.rewrite(example.jobId), 'rate_limited');
  });

  it('with no money left: a ready example opens and can be written again without the AI, all else is refused', async () => {
    const server = await startApp({ limits: { usdPerDay: 0 } });
    const { app, asked } = server;
    const tab = await visitor(server.port);
    assert.equal(refused(await tab.open()), 'This free demo is paused, and this example is not ready yet.');
    server.prepare();
    const opened = accepted(await tab.open());
    assert.equal(opened.status, 'done');
    assert.equal((await tab.end(opened)).code, CODE);

    const sentence = 'This free demo is paused: the AI cannot change your code at the moment.';
    assert.equal(refused(await tab.rewrite(opened.jobId)), sentence);
    assert.equal(refused(await tab.rewrite(opened.jobId, { codegen: 'llm' })), sentence);
    assert.equal(refused(await tab.rewrite(opened.jobId, { code: CODE, prompt: 'darker' })), sentence);
    const paused = 'This free demo is paused: nothing new can be converted at the moment.';
    assert.equal(refused(await tab.open({ prompt: 'darker' })), paused, 'another wish is another conversion');
    assert.equal(refused(await tab.open({ snippet: { selStartSec: 2, selEndSec: 6 } })), paused);
    assert.equal(refused(await tab.convert()), paused);
    assert.equal(app.jobManager.get(opened.jobId).revision, 1, 'and the example is as it was');

    const plain = accepted(await tab.rewrite(opened.jobId, { codegen: 'm2s', bpmOverride: 90 }));
    assert.equal((await tab.end(plain)).type, 'job.result');
    accepted(await tab.rewrite(opened.jobId)); // as before, so it costs nothing either
    assert.deepEqual(asked, { gpu: 0, llm: 0 });
    assert.equal(server.spent(), 0);
  });

  it('an example that is not ready says so when the day is used up', async () => {
    const server = await startApp({ limits: { usdPerDay: 0.05 } });
    const tab = await visitor(server.port);
    await tab.whole();
    assert.equal(refused(await tab.open()),
      'This free demo has used its money for today. This example is not ready yet. Try it again in about 24 hours.');
  });

  it('eight at the same moment: refused before any cost is known, and each frees at its end what it did not use', async () => {
    const server = await startApp({ limits: { usdPerDay: 5 * HOLD.conversion } });
    const { does, app } = server;
    /** The GPU answers when the test says so. */
    const waiting = [];
    does.gpu = ({ onNumbers, signal }) => new Promise((resolve, reject) => {
      onNumbers({ usd: 0 });
      waiting.push({ onNumbers, resolve, reject });
      signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { code: 'cancelled' })));
    });
    const tabs = await Promise.all(Array.from({ length: 8 }, (_, i) => visitor(server.port, `203.0.113.${i}`)));
    const answers = await Promise.all(tabs.map((tab) => tab.convert()));
    // In the order in which they came: the GPU takes one after the other.
    const running = [...app.jobManager.jobs.keys()].map((id) => answers.find((a) => a.jobId === id));
    assert.equal(running.length, 5);
    for (const answer of answers) if (!running.includes(answer)) refused(answer, 'server_busy');

    const [first, second, third] = running;
    const tabOf = (job) => tabs[answers.indexOf(job)];
    const next = await visitor(server.port, '198.51.100.7');
    await until('the GPU to have the first one', () => waiting.length === 1);
    refused(await next.convert(), 'server_busy');

    // A cheap one: 1.45 cents of its 4 are gone.
    waiting[0].onNumbers({ usd: 0.01 });
    waiting[0].resolve({ events: EVENTS, tempoBpm: 120 });
    await tabOf(first).end(first);
    near(server.spent(), CONVERSION_USD);
    refused(await next.convert(), 'server_busy');

    // One that fails without having cost anything.
    await until('the GPU to have the second one', () => waiting.length === 2);
    waiting[1].reject(Object.assign(new Error('no GPU'), { code: 'gpu_failed' }));
    await tabOf(second).end(second);
    accepted(await next.convert());
    refused(await (await visitor(server.port, '198.51.100.8')).convert(), 'server_busy');

    // One that is cancelled while the GPU works on it.
    await until('the GPU to have the third one', () => waiting.length === 3);
    waiting[2].onNumbers({ usd: 0.002 });
    tabOf(third).cancel(third.jobId);
    await tabOf(third).end(third);
    near(server.spent(), CONVERSION_USD + 0.002);
    accepted(await (await visitor(server.port, '198.51.100.8')).convert());
    for (const job of app.jobManager.jobs.values()) app.jobManager.cancel(job.id);
  });

  it('a cancelled job holds its money until nothing works on it any more', async () => {
    const server = await startApp({ limits: { usdPerDay: HOLD.conversion } });
    let release;
    server.does.gpu = ({ onNumbers }) => new Promise((resolve) => {
      release = () => { onNumbers({ usd: 0.001 }); resolve({ events: EVENTS, tempoBpm: 120 }); };
    });
    const tab = await visitor(server.port);
    const job = accepted(await tab.convert());
    await until('the GPU to work', () => release);
    tab.cancel(job.jobId);
    assert.equal((await tab.end(job)).code, 'cancelled');
    refused(await tab.convert(), 'server_busy');
    release();
    await until('its row', () => server.spent() > 0);
    refused(await tab.convert()); // and now it is known what it has cost
    near(server.spent(), 0.001);
  });

  it('holds for a change in words by the length of the code', async () => {
    const server = await startApp({ limits: { usdPerDay: 0.03 } });
    server.prepare();
    const tab = await visitor(server.port);
    const { jobId } = accepted(await tab.open());
    const change = (code) => tab.rewrite(jobId, { code, prompt: 'darker' });
    // 17,000 characters can cost 5 cents, and there are 3.
    assert.match(refused(await change(CODE + '// long'.repeat(2400))), /^This free demo is paused: the AI cannot change your code/);
    await tab.end(accepted(await change(CODE)));
  });

  it('a visitor has a share, and others go on', async () => {
    const server = await startApp({ limits: { usdPerVisitor: 0.05 } });
    const tab = await visitor(server.port);
    await tab.whole();
    assert.match(refused(await tab.convert()), /^You have used your share of this free demo for today\. .* 24 hours\.$/);
    refused(await (await visitor(server.port)).convert()); // a new tab is still the same visitor
    assert.equal((await server.health()).budget, 'ok');
    accepted(await (await visitor(server.port, '198.51.100.7')).convert());
    server.later(DAY);
    server.app.jobManager.sweep();
    assert.ok(server.app.budget.spent.every((s) => s.visitor === null), 'the address is forgotten with the day');
    accepted(await tab.convert());
  });

  it('LIMITS=off has no limit', async () => {
    const server = await startApp({ limits: { enabled: false, usdPerDay: 0, usdPerMonth: 0, usdPerVisitor: 0 } });
    const tab = await visitor(server.port);
    assert.equal((await tab.whole()).type, 'job.result');
    assert.equal((await server.health()).budget, 'off');
  });

  it('stand-ins cost nothing, so development does not end after 25 conversions', async () => {
    const app = createApp(testConfig({
      dataDir: null, transcriber: 'mock', llm: { provider: 'fake' }, ...fakeM2S(), dataGenDir: '/nonexistent', logLevel: 'error',
    }));
    closing(app);
    for (const mode of ['m2s+polish', 'llm']) {
      const job = app.jobManager.createJob({ wavBuffer: makeTestWav(4), codegen: mode, visitor: 'a' });
      await until('the job', () => job.finishedAt);
      assert.equal(app.budget.used.day.usd, 0, mode);
    }
  });
});

describe('a cost that nobody knows', () => {
  /** One conversion through the real adapter, with a GPU that behaves like this. */
  async function convert({ answers, cancelAfterMs, llm = async () => ANSWER, ...runpod }) {
    const server = await startApp({ transcriber: 'runpod' });
    const { createRunpodTranscriber } = await import('../src/transcribe/runpod.mjs');
    let polls = 0;
    const fetchImpl = async (url, { signal } = {}) => {
      const path = url.split('/').at(url.endsWith('/run') ? -1 : -2);
      const answer = path === 'status' ? answers.status[Math.min(polls++, answers.status.length - 1)] : answers[path] ?? {};
      if (answer === 'hangs') return new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
      const { code = 200, ...body } = answer;
      return new Response(JSON.stringify(body), { status: code });
    };
    server.app.jobManager.transcriber = createRunpodTranscriber({
      logLevel: 'error',
      // An hour of this GPU costs so much that a few milliseconds can be seen.
      runpod: { apiKey: 'k', endpointId: 'e', pollIntervalMs: 5, usdPerHour: 3600, fetchImpl, ...runpod },
    });
    server.app.budget.usdPerHour = 3600;
    server.does.llm = llm;
    const tab = await visitor(server.port);
    const job = accepted(await tab.convert());
    if (cancelAfterMs) {
      await new Promise((r) => { setTimeout(r, cancelAfterMs); });
      tab.cancel(job.jobId);
    }
    const end = await tab.end(job);
    await server.stop(); // waits for the work itself, which can end later than the job
    return { end, usd: server.spent() };
  }
  const OUTPUT = { events: [{ onset_s: 0, offset_s: 0.5, pitch: 40, velocity: 90, program: 38, is_drum: false }], tempo_bpm: 120 };
  const RUN = { id: 'g1', status: 'IN_QUEUE' };

  it('is none when no GPU ever had the job', async () => {
    const refusal = await convert({ answers: { run: { code: 401, error: 'wrong key' }, status: [] } });
    assert.deepEqual([refusal.end.code, refusal.usd], ['transcriber_unavailable', 0]);
    const nobody = await convert({ answers: { run: 'hangs', status: [] }, submitTimeoutMs: 100 });
    assert.deepEqual([nobody.end.code, nobody.usd], ['gpu_failed', 0]);
    const unconfigured = await convert({ answers: { status: [] }, apiKey: undefined });
    assert.deepEqual([unconfigured.end.code, unconfigured.usd], ['transcriber_unavailable', 0]);
  });

  it('is the time we waited, times the price, when the GPU had it and gave no price', async () => {
    const working = [{ status: 'IN_PROGRESS' }];
    const slow = await convert({ answers: { run: RUN, status: working }, maxWaitMs: 200 });
    assert.equal(slow.end.code, 'gpu_timeout');
    assert.ok(slow.usd >= 0.2 && slow.usd < 5, `$${slow.usd} for at least 0.2 s at $1 a second`);
    const cancelled = await convert({ answers: { run: RUN, status: working }, cancelAfterMs: 200 });
    assert.equal(cancelled.end.code, 'cancelled');
    assert.ok(cancelled.usd >= 0.1 && cancelled.usd < 5, `$${cancelled.usd}`);
  });

  it('is known from RunPod in all other cases, also when the run has failed', async () => {
    const failed = await convert({ answers: { run: RUN, status: [{ status: 'FAILED', error: 'out of memory', delayTime: 100, executionTime: 150 }] } });
    assert.equal(failed.end.code, 'gpu_failed');
    near(failed.usd, 0.25);
    const good = await convert({ answers: { run: RUN, status: [{ status: 'COMPLETED', output: OUTPUT, delayTime: 100, executionTime: 150 }] } });
    assert.equal(good.end.type, 'job.result');
    near(good.usd, 0.2545);
  });

  it('is of both runs when the first one found no router', async () => {
    const { end, usd } = await convert({
      answers: {
        run: RUN,
        status: [
          { status: 'COMPLETED', output: { error: "model_version 'auto' not found" }, delayTime: 100, executionTime: 0 },
          { status: 'COMPLETED', output: OUTPUT, delayTime: 0, executionTime: 200 },
        ],
      },
    });
    assert.equal(end.type, 'job.result');
    near(usd, 0.3045);
  });

  it('of the language model is a fixed one, unless it has refused', async () => {
    const answers = { run: RUN, status: [{ status: 'COMPLETED', output: OUTPUT, delayTime: 0, executionTime: 0 }] };
    const cost = async (llm) => (await convert({ answers, llm })).usd;
    near(await cost(async () => ({ ...ANSWER, ran: 'a-model-of-tomorrow' })), 0.03);
    near(await cost(async () => { throw new Error('socket hang up'); }), 0.03);
    assert.equal(await cost(async () => { throw Object.assign(new Error('overloaded'), { status: 529 }); }), 0);
  });
});

describe('a use that came to nothing', () => {
  const fault = (code) => async () => { throw Object.assign(new Error(code), { code }); };

  it('is given back when the fault was ours', async () => {
    const server = await startApp({ limits: { conversionsPerHour: 1, conversionsPerDay: 1 } });
    const tab = await visitor(server.port);
    const { gpu } = server.does;
    server.does.gpu = fault('gpu_timeout');
    assert.equal((await tab.whole()).code, 'gpu_timeout');
    server.does.gpu = gpu;
    assert.equal((await tab.whole()).type, 'job.result', 'it was the only one of this hour, and of the day');
    refused(await tab.convert(), 'rate_limited');
  });

  it('for every fault of ours, and for no other end', async () => {
    const ours = [
      'transcriber_failed', 'transcriber_unavailable', 'gpu_timeout', 'gpu_failed', 'codegen_failed', 'codegen_unavailable',
      'llm_failed', 'upload_not_found', 'internal',
    ];
    const others = ['nothing_heard', 'validation_exhausted', 'change_failed', 'invalid_wav', 'snippet_out_of_range'];
    const server = await startApp({ limits: { conversionsPerHour: 100 } });
    const back = [];
    server.app.limits.giveBack = (what, who) => back.push([what, who]);
    const tab = await visitor(server.port);
    for (const code of [...ours, ...others]) {
      back.length = 0;
      server.does.gpu = fault(code);
      assert.equal((await tab.whole()).code, code);
      assert.deepEqual(back, ours.includes(code) ? [['convert', '203.0.113.9']] : [], code);
    }
  });

  it('is not when the visitor has cancelled: the GPU has worked for it', async () => {
    const server = await startApp({ limits: { conversionsPerHour: 1 } });
    server.does.gpu = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    const tab = await visitor(server.port);
    const job = accepted(await tab.convert());
    await until('the GPU to work', () => server.asked.gpu);
    tab.cancel(job.jobId);
    assert.equal((await tab.end(job)).code, 'cancelled');
    refused(await tab.convert(), 'rate_limited');
  });

  it('is given back for a rewrite and a change, too', async () => {
    const server = await startApp({ limits: { regenerationsPerHour: 2 } });
    server.prepare();
    const tab = await visitor(server.port);
    const { jobId } = accepted(await tab.open());
    const change = () => tab.rewrite(jobId, { code: CODE, prompt: 'darker' });
    server.does.llm = async () => { throw Object.assign(new Error('overloaded'), { status: 529 }); };
    for (const failing of [change, () => tab.rewrite(jobId, { codegen: 'llm' })]) {
      assert.equal((await tab.end(accepted(await failing()))).code, 'llm_failed');
    }
    // Both are there again. An answer that nobody can use is no fault of ours.
    server.does.llm = async () => ({ ...ANSWER, text: 'No.' });
    for (let i = 0; i < 2; i += 1) assert.equal((await tab.end(accepted(await change()))).code, 'change_failed');
    refused(await change(), 'rate_limited');
  });

  it('is given back when there is nothing to write again', async () => {
    const server = await startApp({ limits: { regenerationsPerHour: 3, regenerationsPerDay: 3 } });
    server.prepare();
    const tab = await visitor(server.port);
    const { jobId } = accepted(await tab.open());
    server.does.gpu = fault('gpu_failed');
    const withoutNotes = await tab.whole();
    server.does.gpu = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    const running = accepted(await tab.convert());
    refused(await tab.rewrite('unknown'), 'job_not_found');
    refused(await tab.rewrite(withoutNotes.jobId), 'job_not_found');
    refused(await tab.rewrite(running.jobId), 'job_busy');
    // All three are there again, for this visitor and for the day.
    const rewrite = () => tab.rewrite(jobId, { codegen: 'm2s' });
    for (let i = 0; i < 3; i += 1) await tab.end(accepted(await rewrite()));
    refused(await rewrite(), 'rate_limited');
  });

  it('no more often than the limit allows', async () => {
    const server = await startApp({ limits: { conversionsPerHour: 2 } });
    server.does.gpu = fault('gpu_failed');
    const tab = await visitor(server.port);
    for (let i = 0; i < 4; i += 1) await tab.whole();
    refused(await tab.convert(), 'rate_limited');
    accepted(await (await visitor(server.port, '198.51.100.7')).convert());
  });

  it('the money is not: it was spent', async () => {
    const server = await startApp();
    server.does.gpu = async ({ onNumbers }) => { onNumbers({ usd: 0.02 }); return fault('gpu_failed')(); };
    await (await visitor(server.port)).whole();
    near(server.spent(), 0.02);
  });
});

describe('/healthz', () => {
  it('says in one word which limit is in the way, and the amounts only on this machine', async () => {
    const server = await startApp({ limits: { usdPerDay: 0.05, usdPerMonth: 0.06 } });
    const { app } = server;
    assert.equal((await server.health()).budget, 'ok');
    const tab = await visitor(server.port);
    await tab.whole();
    assert.equal((await server.health()).budget, 'day');
    app.budget.spend('job', null, { step: 'llm', startedAt: Date.now(), ms: 0, usd: 0.02 });
    const everybody = await server.health();
    assert.equal(everybody.budget, 'month');
    assert.equal(everybody.usd, undefined);
    assert.ok(!/0\.0\d/.test(JSON.stringify(everybody)), 'no amount anywhere');
    const { usd } = await server.health({});
    near(usd.day.usd, CONVERSION_USD + 0.02);
    assert.deepEqual([usd.day.max, usd.month.max], [0.05, 0.06]);
  });

  it('notices when three conversions in a row fail for a reason of ours', async () => {
    const server = await startApp();
    const tab = await visitor(server.port);
    const { gpu } = server.does;
    const convert = async (code) => {
      server.does.gpu = code ? async () => { throw Object.assign(new Error(code), { code }); } : gpu;
      await tab.whole();
      return (await server.health()).conversions;
    };
    for (const [code, health] of [
      ['gpu_failed', 'ok'], ['gpu_timeout', 'ok'], ['transcriber_unavailable', 'failing'], ['gpu_failed', 'failing'],
      [null, 'ok'], ['gpu_failed', 'ok'], ['gpu_failed', 'ok'], ['nothing_heard', 'ok'], ['gpu_failed', 'ok'],
    ]) assert.equal(await convert(code), health, `${code}`);
  });

  it('a cancelled conversion says nothing about ours', async () => {
    const server = await startApp();
    const tab = await visitor(server.port);
    server.does.gpu = async () => { throw Object.assign(new Error('no GPU'), { code: 'gpu_failed' }); };
    for (let i = 0; i < 3; i += 1) await tab.whole();
    server.does.gpu = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('aborted'))); });
    const job = accepted(await tab.convert());
    await until('the GPU to work', () => server.asked.gpu === 4);
    tab.cancel(job.jobId);
    await tab.end(job);
    assert.equal((await server.health()).conversions, 'failing');
  });
});

describe('a limit in dollars and a restart', { skip: noSqlite }, () => {
  it('forgets none of the two sums, and the shares begin at zero', async () => {
    const dataDir = tempDir();
    const limits = { usdPerDay: 0.05, usdPerMonth: 1, usdPerVisitor: 0.05 };
    const one = await startApp({ dataDir, limits });
    const tab = await visitor(one.port);
    await tab.whole();
    one.app.store.addStep({ job: 'j', revision: 1, step: 'llm', startedAt: Date.now() - 3 * DAY, ms: 1, usd: 0.5 });
    one.app.store.addStep({ job: 'j', revision: 1, step: 'llm', startedAt: Date.now() - 31 * DAY, ms: 1, usd: 7 });
    refused(await tab.convert());
    await one.stop();

    const two = await startApp({ dataDir, limits, examples: one.examples });
    near(two.app.budget.used.day.usd, CONVERSION_USD);
    near(two.app.budget.used.month.usd, CONVERSION_USD + 0.5);
    assert.match(refused(await (await visitor(two.port)).convert()), /This free demo has used its money for today/);
    assert.ok(two.app.budget.spent.every((s) => s.visitor === null), 'whose it was is nowhere on the disk');
  });

  it('a step without a known cost counts the same after it', async () => {
    const dataDir = tempDir();
    const one = await startApp({ dataDir });
    one.does.llm = async () => { throw new Error('socket hang up'); };
    await (await visitor(one.port)).whole();
    near(one.spent(), 0.04);
    assert.equal(readSteps(dataDir, 0).find((r) => r.step === 'llm').usd_estimate, null, 'the disk does not pretend to know it');
    await one.stop();
    near((await startApp({ dataDir, examples: one.examples })).spent(), 0.04);
  });

  it('a kind of work that comes later counts as well, as soon as it has a cost', async () => {
    const dataDir = tempDir();
    const one = await startApp({ dataDir });
    one.app.store.addStep({ job: 'j', revision: 1, step: 'beats', startedAt: Date.now() - DAY / 2, ms: 1, usd: 0.02 });
    await one.stop();
    near((await startApp({ dataDir, examples: one.examples })).spent(), 0.02);
  });

  it('a job that goes on holds its money again, and counts for nobody', async () => {
    const dataDir = tempDir();
    const limits = { usdPerDay: HOLD.conversion, usdPerVisitor: HOLD.conversion };
    const one = await startApp({ dataDir, limits });
    one.does.gpu = ({ signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
    const { jobId } = accepted(await (await visitor(one.port)).convert());
    await until('the GPU to work', () => one.asked.gpu);
    await one.stop();
    assert.deepEqual(readSteps(dataDir, 0).filter((r) => r.step === 'transcribe').map((r) => r.error), ['server_stops']);

    const two = createApp(testConfig({ ...one.app.jobManager.config, dataDir }));
    let release;
    two.jobManager.transcriber = { transcribe: (wav, { onNumbers }) => new Promise((resolve) => {
      release = () => { onNumbers({ usd: 0.005 }); resolve({ events: [], tempoBpm: 120 }); };
    }) };
    await new Promise((r) => { two.server.listen(0, '127.0.0.1', r); });
    closing(two);
    assert.equal(two.budget.used.day.usd, 0, 'the row of the stop has no cost, or the run would count twice');
    refused(await (await visitor(two.server.address().port)).convert(), 'server_busy');
    await until('the GPU to be asked', () => release);
    release();
    await until('its end', () => two.jobManager.get(jobId).finishedAt);
    near(two.budget.used.day.usd, 0.005);
  });

  it('reads what an older version of the server has written', async () => {
    const dataDir = tempDir();
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(dataDir, 'restrudel.db'));
    db.exec(readFileSync(new URL('./fixtures/schema1.sql', import.meta.url), 'utf8'));
    db.exec(`UPDATE steps SET started_at = ${Date.now() - HOUR}`);
    db.close();
    near((await startApp({ dataDir })).spent(), 0.002);
  });

  it('without a disk it works from memory, and begins at zero', async () => {
    const one = await startApp({ limits: { usdPerDay: 0.05 } });
    const tab = await visitor(one.port);
    await tab.whole();
    refused(await tab.convert());
    await one.stop();
    assert.equal((await startApp()).spent(), 0);
  });

  it('goes on counting when the disk fails', async () => {
    const server = await startApp({ dataDir: tempDir(), limits: { usdPerDay: 0.05 } });
    server.app.store.addStep = () => false;
    const tab = await visitor(server.port);
    await tab.whole();
    refused(await tab.convert());
  });
});

describe('the examples that are opened', () => {
  it('have a total limit: the oldest go that nobody has worked on', async () => {
    const dataDir = noSqlite ? null : tempDir();
    const server = await startApp({ dataDir, limits: { openedExamples: 3 } });
    const { app } = server;
    server.prepare();
    const tab = await visitor(server.port);
    const own = accepted(await tab.convert());
    await tab.end(own);
    // Of this one the wish has failed, so what the visitor has is still the kept answer.
    const worked = accepted(await tab.open());
    server.does.llm = async () => ({ ...ANSWER, text: 'No.' });
    assert.equal((await tab.end(accepted(await tab.rewrite(worked.jobId, { code: CODE, prompt: 'darker' })))).code, 'change_failed');
    const opened = [];
    for (let i = 0; i < 5; i += 1) opened.push(accepted(await (await visitor(server.port, `203.0.113.${i}`)).open()).jobId);
    assert.deepEqual([...app.jobManager.jobs.keys()], [own.jobId, worked.jobId, ...opened.slice(2)]);
    if (!dataDir) return;
    const store = openStore({ dataDir }, null);
    closing(store);
    assert.deepEqual(new Set(store.takeKept('jobs').map((job) => job.id)), new Set(app.jobManager.jobs.keys()), 'from the disk at once, too');
  });

  it('so many of them that no visitor ever notices', () => {
    assert.ok(loadConfig({}).limits.openedExamples >= 5 * loadConfig({}).limits.examplesPerHour);
  });
});

// There is no engine here to check the code with, so none of these is kept as an
// answer. That it is, is in examples.test.mjs.
describe('npm run examples and the money', () => {
  const songs = Array.from({ length: 23 }, (_, i) => ({ ...SONG, id: `song-${i}`, title: `Song ${i}`, file: `song-${i}.wav`, seconds: 7 }));
  const command = ({ port, examples: { list, dir } }, ...args) => promisify(execFile)(process.execPath, [
    fileURLToPath(new URL('../src/prepare.mjs', import.meta.url)), ...args,
  ], { env: { PATH: process.env.PATH, PORT: String(port), EXAMPLES_LIST: list, EXAMPLES_DIR: dir } }).catch((e) => e);

  it('converts more of them than one visitor may, and says what that has cost', async () => {
    const server = await startApp({ examples: listOf(...songs), limits: { usdPerVisitor: HOLD.conversion } });
    const { stdout } = await command(server);
    assert.equal(stdout.match(/^Song \d+: converted in /gm).length, 23);
    assert.ok(stdout.endsWith('\nWith all visitors that is about $0.33 of $1 in the last 24 hours, $0.33 of $10 in the last 30 days.\n'), stdout);
    near(server.spent(), 23 * CONVERSION_USD);
    assert.equal(server.app.budget.refusal('203.0.113.9', HOLD.conversion), null, 'nobody\'s share is smaller for it');
  });

  it('stops at the limit for everybody like all others, and says why', async () => {
    const server = await startApp({ examples: listOf(...songs.slice(0, 3)), limits: { usdPerDay: 0.05 } });
    const { stdout, code } = await command(server);
    assert.equal(code, 1);
    assert.match(stdout, /^Song 0: converted in [\s\S]*\nSong 1: failed: This free demo has used its money for today\. This example is not ready yet\. .*\[budget_used\]\nSong 2: failed: /);
    assert.equal(server.asked.gpu, 1);
    server.app.limits.rules.convert[1].max = 1;
    server.app.budget.rules.day.max = 1;
    assert.match((await command(server)).stdout, /Song 1: failed: This demo has used its conversions for today.*\[rate_limited\]/);
  });

  it('only that command: a local page is a visitor like any other', async () => {
    const server = await startApp({ limits: { conversionsPerHour: 1 } });
    const tab = await openTab(server.port);
    closing(tab);
    const convert = async (requestId, more) => {
      tab.ws.send(JSON.stringify({
        type: 'job.create', requestId, ...USUAL, uploadId: 'example:my-song', snippet: { selStartSec: 1, selEndSec: 6 }, ...more,
      }));
      const answer = await tab.inbox.next((m) => m.requestId === requestId);
      if (answer.type === 'job.accepted') await tab.inbox.next((m) => m.jobId === answer.jobId && m.type === 'job.result');
      return answer.code ?? 'accepted';
    };
    assert.equal(await convert('one'), 'accepted');
    assert.equal(await convert('two'), 'rate_limited');
    assert.equal(await convert('three', { answer: 'new' }), 'accepted');
  });
});

describe('npm run stats', { skip: noSqlite }, () => {
  it('says both sums and both limits, and counts what has no known cost', async () => {
    const dataDir = tempDir();
    const server = await startApp({ dataDir });
    await (await visitor(server.port)).whole();
    server.app.store.addStep({ job: 'j', revision: 1, step: 'llm', startedAt: Date.now() - 3 * DAY, ms: 1, error: 'cancelled' });
    server.app.store.addStep({ job: 'j', revision: 1, step: 'llm', startedAt: Date.now() - 29 * DAY, ms: 1, usd: 2 });
    const { stdout } = await promisify(execFile)(process.execPath, [
      fileURLToPath(new URL('../src/stats.mjs', import.meta.url)), '--dir', dataDir, '--days', '1',
    ], { env: { PATH: process.env.PATH, LIMIT_USD_PER_DAY: '0.5' } });
    assert.match(stdout, /\nCost: \$0\.0145, an estimate .*\nThe limits count \$0\.01 of \$0\.50 in the last 24 hours, \$2\.04 of \$10 in the last 30 days\.\n$/);
  });

  it('counts exactly like the server', async () => {
    const dataDir = tempDir();
    const server = await startApp({ dataDir });
    server.does.llm = async () => { throw new Error('socket hang up'); };
    await (await visitor(server.port)).whole();
    const rows = readSteps(dataDir, 0).map((r) => ({ step: r.step, startedAt: r.started_at, ms: r.ms, error: r.error, usd: r.usd_estimate }));
    assert.equal(spending(rows, server.app.jobManager.config), `The limits count ${inDollars(server.app.budget.used)}.`);
  });
});
