// examples.test.mjs — the example songs: no upload, and an answer that is kept
// once it is there. What it costs, when it is another conversion after all, and
// when it goes again.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import WebSocket from 'ws';

import { loadConfig } from '../src/config.mjs';
import { Examples, USUAL } from '../src/examples.mjs';
import { probeAudio } from '../src/lib/audio.mjs';
import { prepare } from '../src/prepare.mjs';
import { createApp } from '../src/server.mjs';
import { readSteps } from '../src/store.mjs';
import {
  closeAfterEach, fakeM2S, findDataGenDir, makeTestWav, noSqlite, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const closing = closeAfterEach();
const noEngine = findDataGenDir() ? false : 'data_gen/node_modules is not installed';
const SONG = { id: 'my-song', title: 'My Song', by: 'Me', file: 'my-song.wav', seconds: 12, part: [1, 6], credit: 'me' };

/** A folder with a list and its recordings, as the page has it. */
function listOf(...songs) {
  const dir = tempDir();
  const list = join(dir, 'examples.json');
  writeFileSync(list, JSON.stringify(songs));
  for (const { file, seconds } of songs) writeFileSync(join(dir, file), makeTestWav(seconds));
  return { list, dir };
}

/** A server whose GPU and language model are stand-ins that count how often they are asked. */
async function start({ examples = listOf(SONG), ...overrides } = {}) {
  const app = createApp(testConfig({
    examples,
    dataDir: null,
    transcriber: 'mock',
    llm: { provider: 'fake' },
    ...fakeM2S(),
    dataGenDir: findDataGenDir() ?? '/nonexistent',
    logLevel: 'error',
    ...overrides,
  }));
  let closed = null;
  const stop = () => (closed ??= app.close());
  closing({ close: stop });
  const asked = { gpu: 0, llm: 0 };
  const { transcriber, llm } = app.jobManager;
  app.jobManager.transcriber = { ...transcriber, transcribe: (...args) => { asked.gpu += 1; return transcriber.transcribe(...args); } };
  app.jobManager.llm = { complete: (...args) => { asked.llm += 1; return llm.complete(...args); } };
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  return { app, asked, examples, stop, port: app.server.address().port };
}

/** A visitor's tab. Through Caddy, as on the real server: that is what the address in the header means. */
async function visitor(port, address = '203.0.113.9') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'x-forwarded-for': address } });
  const all = [];
  ws.on('message', (data) => all.push(JSON.parse(data.toString())));
  await once(ws, 'open');
  closing({ close: () => ws.terminate() });
  const tab = {
    ws,
    all,
    /** Send it, and wait for the end of it: [how it was accepted, what came of it]. */
    async ask(message) {
      const from = all.length;
      ws.send(JSON.stringify(message));
      const over = (m) => m.type === 'job.result' || m.type === 'job.error';
      await until('an answer', () => all.slice(from).some(over));
      const mine = all.slice(from);
      return [mine.find((m) => m.type === 'job.accepted') ?? null, mine.find(over)];
    },
    /** What the page sends when somebody converts the example without changing anything. */
    open: (more = {}) => tab.ask({
      type: 'job.create', requestId: 'r', prompt: '', ...USUAL, uploadId: 'example:my-song',
      snippet: { selStartSec: SONG.part[0], selEndSec: SONG.part[1] }, ...more,
    }),
  };
  return tab;
}

describe('the list of the examples', () => {
  it('the real one: every recording is there, as long as it says, and its part can be converted', async () => {
    const config = loadConfig({});
    const list = JSON.parse(readFileSync(config.examples.list, 'utf8'));
    const warnings = [];
    const { songs } = new Examples({ config, log: { warn: (text) => warnings.push(text) } });
    assert.deepEqual(warnings, []);
    assert.equal(songs.length, list.length);
    assert.ok(songs.length > 0);
    const readme = readFileSync(join(config.examples.dir, 'README.md'), 'utf8');
    for (const { file, seconds, part, credit } of list) {
      const path = join(config.examples.dir, file);
      const { durationSec } = await probeAudio(path, { ffprobeBin: config.uploads.ffprobeBin });
      assert.ok(Math.abs(durationSec - seconds) < 0.1, `${file} is ${durationSec} s long, not ${seconds}`);
      const length = part[1] - part[0];
      assert.ok(length >= config.limits.minSnippetSec && length <= config.limits.maxSnippetSec, `the part of ${file}`);
      assert.ok(statSync(path).size < 500_000, `${file} is too big for a phone`);
      assert.ok(credit, `${file}: who made it?`);
      assert.ok(readme.includes(`\`${file}\``), `${file} is not in the README, with its licence`);
    }
  });

  it('leaves out what it cannot use, says so once, and goes on without a list', () => {
    const { list, dir } = listOf(SONG);
    const read = (songs) => {
      const warnings = [];
      if (songs) writeFileSync(list, JSON.stringify(songs));
      const examples = new Examples({ config: testConfig({ examples: { list: songs ? list : join(dir, 'none.json'), dir } }), log: { warn: (w) => warnings.push(w) } });
      return { found: examples.songs.map((s) => s.id), warnings };
    };
    const bad = [
      { ...SONG, id: '../up' }, { ...SONG, id: 'a', file: '../my-song.wav' }, { ...SONG, id: 'b', file: 'gone.mp3' },
      { ...SONG, id: 'c', part: [5, 13] }, { ...SONG, id: 'd', seconds: undefined }, { ...SONG, id: 'e', title: '' },
    ];
    const { found, warnings } = read([...bad, SONG]);
    assert.deepEqual(found, ['example:my-song']);
    assert.equal(warnings.length, bad.length, warnings.join('\n'));
    assert.deepEqual(read(null).found, []);
    assert.equal(read(null).warnings.length, 1);
  });

  it('knows a song by its id and by nothing else', async () => {
    const { app, port } = await start();
    const { path } = app.examples.get('example:my-song');
    assert.ok(existsSync(path));
    const tab = await visitor(port);
    for (const uploadId of ['example:../examples', 'example:my-song/../my-song', 'example:', 'my-song', 'example:my-song.wav', path, '__proto__', 'example:__proto__']) {
      const [accepted, answer] = await tab.open({ uploadId });
      assert.equal(accepted, null, uploadId);
      assert.equal(answer.code, 'upload_not_found', uploadId);
    }
  });
});

describe('an example', { skip: noEngine }, () => {
  it('is converted without an upload the first time, and opens at once from then on', async () => {
    const { app, asked, port } = await start();
    const [accepted, first] = await (await visitor(port)).open();
    assert.equal(accepted.status, 'queued');
    assert.equal(first.type, 'job.result', JSON.stringify(first));
    assert.equal(first.madeAt, undefined, 'this visitor has waited for it');
    assert.deepEqual(asked, { gpu: 1, llm: 1 });

    const [ready, second] = await (await visitor(port, '198.51.100.7')).open({ peakDb: null });
    assert.equal(ready.status, 'done');
    assert.notEqual(ready.jobId, accepted.jobId);
    assert.deepEqual(asked, { gpu: 1, llm: 1 }, 'nobody was asked again');
    const { madeAt, ...answer } = second;
    assert.equal(madeAt, app.jobManager.get(accepted.jobId).finishedAt);
    assert.deepEqual(answer, { ...first, jobId: ready.jobId });
    assert.deepEqual(app.examples.count, { listed: 1, ready: 1 });
  });

  it('that is ready costs nothing: it opens with every limit used up and no place free', async () => {
    const { app, asked, port } = await start({ limits: { conversionsPerHour: 1, conversionsPerDay: 1 } });
    const tab = await visitor(port);
    await tab.open();
    const [, refused] = await tab.open({ prompt: 'darker' });
    assert.equal(refused.code, 'rate_limited');
    app.jobManager.full = () => ({ code: 'server_busy', message: 'full' });
    for (let i = 0; i < 3; i++) {
      const [accepted, answer] = await tab.open();
      assert.equal(accepted.status, 'done');
      assert.equal(answer.type, 'job.result');
    }
    assert.deepEqual(asked, { gpu: 1, llm: 1 });
  });

  it('has a generous limit of its own, so that a program cannot fill the server with it', async () => {
    const { port } = await start({ limits: { examplesPerHour: 2 } });
    const tab = await visitor(port);
    await tab.open();
    await tab.open();
    await tab.open();
    const [, refused] = await tab.open();
    assert.equal(refused.code, 'rate_limited');
    assert.match(refused.message, /examples/);
    const [other] = await (await visitor(port, '198.51.100.7')).open();
    assert.equal(other.status, 'done');
  });

  it('is a conversion like any other as soon as somebody wants something else, and that is not kept', async () => {
    const { app, asked, port } = await start();
    const tab = await visitor(port);
    await tab.open();
    const before = app.examples.answer(app.examples.keys[0]);
    const others = [
      { snippet: { selStartSec: 2, selEndSec: 6 } }, { snippet: { selStartSec: 1, selEndSec: 5.9 } },
      { prompt: 'darker' }, { bpmHint: 90 }, { model: 'base' }, { peakDb: -6 }, { codegen: 'm2s' }, { codegen: 'llm' },
    ];
    for (const other of others) {
      const { gpu } = asked;
      const [accepted, answer] = await tab.open(other);
      assert.equal(accepted.status, 'queued', JSON.stringify(other));
      assert.equal(answer.type, 'job.result', JSON.stringify([other, answer]));
      assert.equal(asked.gpu, gpu + 1, JSON.stringify(other));
    }
    assert.equal(app.examples.answer(app.examples.keys[0]), before);
    const [accepted] = await tab.open({ snippet: { selStartSec: 1.004, selEndSec: 5.996 }, prompt: '  ' });
    assert.equal(accepted.status, 'done', 'the page rounds the seconds');
  });

  it('is not kept when the conversion failed, or when only half of it worked', async () => {
    const { app, port } = await start();
    const { transcriber, llm } = app.jobManager;
    const tab = await visitor(port);
    app.jobManager.transcriber = { transcribe: async () => { throw Object.assign(new Error('no GPU'), { code: 'gpu_failed' }); } };
    assert.equal((await tab.open())[1].code, 'gpu_failed');
    app.jobManager.transcriber = { transcribe: async () => ({ events: [] }) };
    assert.equal((await tab.open())[1].code, 'nothing_heard');
    app.jobManager.transcriber = transcriber;
    app.jobManager.llm = { complete: async () => { throw new Error('no model'); } };
    const [, half] = await tab.open();
    assert.equal(half.codegen, 'm2s', 'the visitor has the code all the same');
    assert.deepEqual(app.examples.count, { listed: 1, ready: 0 });
    app.jobManager.llm = llm;
    const [accepted] = await tab.open();
    assert.equal(accepted.status, 'queued');
    assert.deepEqual(app.examples.count, { listed: 1, ready: 1 });
  });

  it('that is ready is a job like any other: rewritten, looked at again, and the kept answer stays as it was', async () => {
    const { app, asked, port } = await start();
    const tab = await visitor(port);
    await tab.open();
    const before = JSON.stringify(app.examples.answer(app.examples.keys[0]));
    const [{ jobId }] = await tab.open();
    const [accepted, rewritten] = await tab.ask({ type: 'job.regenerate', requestId: 'r2', jobId, codegen: 'm2s', bpmOverride: 77 });
    assert.equal(accepted.revision, 2);
    assert.equal(rewritten.codegen, 'm2s');
    assert.equal(rewritten.madeAt, undefined, 'this one is new');
    assert.deepEqual(asked, { gpu: 1, llm: 1 });
    const [, again] = await (await visitor(port)).ask({ type: 'job.subscribe', jobId });
    assert.equal(again.revision, 2);
    assert.equal(JSON.stringify(app.examples.answer(app.examples.keys[0])), before);
  });

  it('only a program on the server itself may ask for another answer than the kept one', async () => {
    const { asked, port } = await start();
    const tab = await visitor(port);
    await tab.open();
    for (const answer of ['new', 'current']) assert.equal((await tab.open({ answer }))[0].status, 'done');
    assert.equal(asked.gpu, 1);
    const local = await openTab(port);
    closing(local);
    local.ws.send(JSON.stringify({
      type: 'job.create', ...USUAL, uploadId: 'example:my-song', answer: 'new', snippet: { selStartSec: 1, selEndSec: 6 },
    }));
    assert.equal((await local.inbox.next((m) => m.type === 'job.accepted')).status, 'queued');
  });
});

describe('the kept answers on the disk', { skip: noSqlite || noEngine }, () => {
  const inFile = (dir, sql, ...args) => {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(dir, 'restrudel.db'));
    try {
      return db.prepare(sql).all(...args);
    } finally {
      db.close();
    }
  };

  it('are there after a restart, and so is the job that was opened from one', async () => {
    const dataDir = tempDir();
    const one = await start({ dataDir });
    const tab = await visitor(one.port);
    await tab.open();
    const [{ jobId }, opened] = await tab.open();
    await one.stop();

    const two = await start({ dataDir, examples: one.examples });
    const again = await visitor(two.port);
    const [, back] = await again.ask({ type: 'job.subscribe', jobId });
    assert.deepEqual(back, opened);
    const [accepted, answer] = await again.open();
    assert.equal(accepted.status, 'done');
    assert.equal(answer.code, opened.code);
    assert.deepEqual(answer.events, opened.events);
    assert.deepEqual(two.asked, { gpu: 0, llm: 0 });
  });

  it('are told apart in the numbers, and cost nothing', async () => {
    const dataDir = tempDir();
    const { port } = await start({ dataDir });
    const tab = await visitor(port);
    await tab.open();
    const before = readSteps(dataDir, 0).length;
    await tab.open();
    const rows = readSteps(dataDir, 0).slice(before);
    assert.deepEqual(rows.map((r) => [r.step, r.usd_estimate, r.error]), [['example', null, null]]);
  });

  it('go when the recording, its part or the list is another one', async () => {
    const dataDir = tempDir();
    const other = { ...SONG, id: 'other', file: 'other.wav' };
    const { list, dir } = listOf(SONG, other);
    const examples = { list, dir };
    let app = await start({ dataDir, examples });
    let tab = await visitor(app.port);
    await tab.open();
    await tab.open({ uploadId: 'example:other' });
    assert.deepEqual(app.app.examples.count, { listed: 2, ready: 2 });
    await app.stop();

    writeFileSync(join(dir, SONG.file), makeTestWav(12.5)); // another recording under the same name
    app = await start({ dataDir, examples });
    assert.deepEqual(app.app.examples.count, { listed: 2, ready: 1 });
    assert.deepEqual(inFile(dataDir, 'SELECT count(*) AS n FROM answers').map((r) => r.n), [1]);
    tab = await visitor(app.port);
    assert.equal((await tab.open({ uploadId: 'example:other' }))[0].status, 'done');
    await app.stop();

    writeFileSync(list, JSON.stringify([SONG, { ...other, part: [2, 7] }]));
    app = await start({ dataDir, examples });
    assert.deepEqual(app.app.examples.count, { listed: 2, ready: 0 });
    assert.deepEqual(inFile(dataDir, 'SELECT count(*) AS n FROM answers').map((r) => r.n), [0]);
    await (await visitor(app.port)).open();
    await app.stop();

    writeFileSync(list, JSON.stringify([other])); // taken off the list
    app = await start({ dataDir, examples });
    assert.deepEqual(inFile(dataDir, 'SELECT count(*) AS n FROM answers').map((r) => r.n), [0]);
  });

  it('stay when the server starts while a recording is missing or the list is damaged', async () => {
    const dataDir = tempDir();
    const examples = listOf(SONG);
    const recording = join(examples.dir, SONG.file);
    const good = readFileSync(examples.list, 'utf8');
    const first = await start({ dataDir, examples });
    await (await visitor(first.port)).open();
    await first.stop();

    const damages = {
      'no recording': () => renameSync(recording, `${recording}.away`),
      'a comma too many': () => writeFileSync(examples.list, good.replace('}]', '},]')),
      'an entry without its length': () => writeFileSync(examples.list, good.replace('"seconds":12,', '')),
      'a mistake in the id': () => writeFileSync(examples.list, good.replace('my-song"', 'my song"')),
    };
    for (const [what, damage] of Object.entries(damages)) {
      damage();
      const bad = await start({ dataDir, examples });
      assert.deepEqual(bad.app.examples.count, { listed: 0, ready: 0 }, what);
      const [, answer] = await (await visitor(bad.port)).open();
      assert.equal(answer.code, 'upload_not_found', what);
      await bad.stop();

      writeFileSync(examples.list, good);
      if (existsSync(`${recording}.away`)) renameSync(`${recording}.away`, recording);
      const again = await start({ dataDir, examples });
      assert.deepEqual(again.app.examples.count, { listed: 1, ready: 1 }, what);
      assert.equal((await (await visitor(again.port)).open())[0].status, 'done', what);
      assert.deepEqual(again.asked, { gpu: 0, llm: 0 }, what);
      await again.stop();
    }
  });

  it('a conversion from before a restart is not kept for the recording that came with it', async () => {
    const dataDir = tempDir();
    const gate = join(tempDir(), 'wait');
    writeFileSync(gate, '');
    const one = await start({ dataDir, ...fakeM2S(gate) });
    const tab = await visitor(one.port);
    tab.ws.send(JSON.stringify({
      type: 'job.create', ...USUAL, uploadId: 'example:my-song', snippet: { selStartSec: 1, selEndSec: 6 },
    }));
    await until('the notes', () => tab.all.some((m) => m.status === 'generating'));
    const { jobId } = tab.all.find((m) => m.type === 'job.accepted');
    await one.stop();

    writeFileSync(join(one.examples.dir, SONG.file), makeTestWav(12.5));
    const two = await start({ dataDir, examples: one.examples });
    await until('the job to end', () => two.app.jobManager.get(jobId)?.finishedAt);
    assert.equal(two.app.jobManager.get(jobId).status, 'done');
    assert.deepEqual(two.app.examples.count, { listed: 1, ready: 0 });
    assert.deepEqual(two.app.examples.kept, []);
  });

  it('a file of the version before gets the new table and loses nothing', async () => {
    const dataDir = tempDir();
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(dataDir, 'restrudel.db'));
    db.exec(readFileSync(new URL('./fixtures/schema1.sql', import.meta.url), 'utf8'));
    const now = Date.now();
    db.exec(`UPDATE jobs SET started_at = ${now - 9500}, finished_at = ${now}; UPDATE uploads SET last_used_at = ${now}; UPDATE steps SET started_at = ${now}`);
    db.close();

    const { app, port } = await start({ dataDir, uploads: { dir: undefined } });
    assert.equal(app.store.onDisk, true);
    assert.deepEqual(inFile(dataDir, 'PRAGMA user_version').map((r) => r.user_version), [2]);
    const job = app.jobManager.get('22222222-2222-4222-8222-222222222222');
    assert.equal(job.result.code, 's("bd sd")');
    assert.equal(job.events.length, 2);
    assert.equal(job.tempoBpm, 121);
    assert.equal(app.jobManager.get('33333333-3333-4333-8333-333333333333').error.code, 'nothing_heard');
    assert.equal(readSteps(dataDir, 0).length, 2);
    const tab = await visitor(port);
    const [, rewritten] = await tab.ask({ type: 'job.regenerate', jobId: job.id, codegen: 'm2s' });
    assert.equal(rewritten.revision, 3);
    await tab.open();
    assert.equal((await tab.open())[0].status, 'done');
    assert.deepEqual(inFile(dataDir, 'SELECT count(*) AS n FROM answers').map((r) => r.n), [1]);
  });
});

describe('npm run examples', { skip: noEngine }, () => {
  const other = { ...SONG, id: 'other', title: 'Other', file: 'other.wav' };
  const command = (port, { list, dir }, ...args) => promisify(execFile)(process.execPath, [
    fileURLToPath(new URL('../src/prepare.mjs', import.meta.url)), ...args,
  ], { env: { PATH: process.env.PATH, PORT: String(port), EXAMPLES_LIST: list, EXAMPLES_DIR: dir } });

  it('converts those without an answer, and says of each what came of it', async () => {
    const { app, asked, examples, port } = await start({ examples: listOf(SONG, other) });
    await (await visitor(port)).open();
    const { stdout } = await command(port, examples);
    assert.match(stdout, /^My Song: was there already\nOther: converted in \d+\.\d s\nWith all visitors that is about \$.+\.\n$/);
    assert.deepEqual(app.examples.count, { listed: 2, ready: 2 });
    assert.equal(asked.gpu, 2);
    await command(port, examples, '--again', 'other');
    assert.equal(asked.gpu, 3, 'only the one that was named');
  });

  it('asks again when the converter is another one; the visitors have the old answer until then', async () => {
    const dataDir = tempDir();
    const one = await start({ dataDir });
    await (await visitor(one.port)).open();
    await one.stop();
    if (noSqlite) return;
    const two = await start({ dataDir, examples: one.examples, runpod: { modelVersion: 'a-new-one' } });
    assert.equal((await (await visitor(two.port)).open())[0].status, 'done');
    assert.equal(two.asked.gpu, 0);
    const { stdout } = await command(two.port, one.examples);
    assert.match(stdout, /My Song: converted in/);
    assert.match((await command(two.port, one.examples)).stdout, /was there already/);
    assert.equal(two.asked.gpu, 1);
  });

  it('goes on after a failure, names it, and ends with 1', async () => {
    const { app, examples, port } = await start({ examples: listOf(SONG, other) });
    const { transcriber } = app.jobManager;
    let calls = 0;
    app.jobManager.transcriber = { transcribe: (...args) => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('the GPU is asleep'), { code: 'gpu_failed' });
      return transcriber.transcribe(...args);
    } };
    await assert.rejects(command(port, examples), (e) => {
      assert.equal(e.code, 1);
      assert.match(e.stdout, /^My Song: failed: the GPU is asleep \[gpu_failed\]\nOther: converted in/);
      return true;
    });
    assert.deepEqual(app.examples.count, { listed: 2, ready: 1 });
  });

  it('ends with 1 when an entry of the list is left out, and when a name is not on it', async () => {
    const examples = listOf(SONG, other);
    const { port } = await start({ examples });
    rmSync(join(examples.dir, other.file));
    /** Ends with 1, and has done what it could. */
    const fails = (args, why) => assert.rejects(command(port, examples, ...args), (e) => {
      assert.equal(e.code, 1);
      assert.match(e.stdout, /^My Song: .+\nWith all visitors .+\n$/);
      assert.match(e.stderr, why);
      return true;
    });
    await fails([], /"other" is left out: there is no /);
    await command(port, examples, 'my-song'); // nobody has asked for the other one
    await fails(['my-song', 'other'], /No such example: other\. There are: my-song\n/);
    writeFileSync(examples.list, '[');
    await assert.rejects(command(port, examples), (e) => e.code === 1 && /^no examples: /.test(e.stderr));
  });

  it('says so when half of it worked, when the song is unknown, and when there is no server', async () => {
    const { app, port, stop } = await start();
    app.jobManager.llm = { complete: async () => { throw new Error('no key'); } };
    const url = `ws://127.0.0.1:${port}/ws`;
    const song = app.examples.songs[0];
    const half = await prepare(url, song, 'current');
    assert.equal(half.ok, false);
    assert.match(half.text, /converted in .* not kept: The AI could not be reached, .*\. The server's log says more\.$/);
    assert.match((await prepare(url, { ...song, id: 'example:new' }, 'current')).text, /upload_not_found/);
    await stop();
    assert.match((await prepare(url, song, 'current')).text, /no connection/);
  });
});
