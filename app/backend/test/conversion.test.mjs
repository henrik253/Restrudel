// conversion.test.mjs — what a conversion looks like from outside: what the page hears and in
// which order, what is written down, what is measured, and what happens when it is stopped or
// something fails in each of its stages. Written before the stages became a list (steps.mjs), so
// that everybody can see that they do what they did.
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { runCommand } from '../src/lib/subprocess.mjs';
import { createApp } from '../src/server.mjs';
import {
  closeAfterEach, encodeJobCreate, findDataGenDir, holdAi, makeTestWav, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const closing = closeAfterEach();
const hasFfmpeg = await runCommand('ffmpeg', ['-version'], { timeoutMs: 5000 }).then(() => true, () => false);
const skip = (hasFfmpeg ? false : 'ffmpeg not installed') || (findDataGenDir() ? false : 'data_gen node_modules not installed');

const EVENTS = [
  { onset: 0, duration: 0.4, pitch: 40, velocity: 90, channel: 'pitched', program: 38 },
  { onset: 0.5, duration: 0.4, pitch: 43, velocity: 90, channel: 'pitched', program: 38 },
  { onset: 0.5, duration: 0.1, pitch: 36, velocity: 100, channel: 'drums' },
];
const failure = (code) => Object.assign(new Error(`told to fail: ${code}`), { code });

/** A server whose cutting and listening go on when the test says so. */
async function stage() {
  const dir = tempDir();
  const gate = join(dir, 'gate');
  const ffmpegBin = join(dir, 'ffmpeg');
  writeFileSync(ffmpegBin, `#!/bin/sh\nwhile [ -e '${gate}' ]; do sleep 0.05; done\nexec ffmpeg "$@"\n`, { mode: 0o755 });
  const app = closing(createApp(testConfig({
    transcriber: 'mock', logLevel: 'error', dataGenDir: findDataGenDir(), llm: { provider: 'fake' }, uploads: { ffmpegBin },
  })));
  const gpu = { asked: [], hold: false };
  app.jobManager.transcriber = {
    name: 'test',
    transcribe(wav, { signal, onProgress, onNumbers }) {
      onNumbers({ usd: 0 });
      return new Promise((resolve, reject) => {
        const answer = () => (gpu.fails ? reject(failure(gpu.fails)) : resolve({ events: gpu.events ?? EVENTS, tempoBpm: 120, meta: { adapter: 'test' } }));
        gpu.asked.push({ signal, answer });
        signal.addEventListener('abort', () => reject(failure('cancelled')));
        onProgress('listening …', 0.5);
        if (!gpu.hold) answer();
      });
    },
  };
  const rows = [];
  const saved = [];
  app.jobManager.store = {
    ...app.store,
    addStep: ({ step, error }) => rows.push(error ? `${step}: ${error}` : step),
    saveJob: (job, parts = {}) => {
      const what = Object.entries(parts).filter(([, part]) => part !== undefined);
      saved.push([job.status, ...what.map(([name, part]) => (part === null ? `no ${name}` : name))].join(' + '));
      return true;
    },
  };
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  const { port } = app.server.address();
  const upload = async () => (await (await fetch(`http://127.0.0.1:${port}/api/upload`, { method: 'POST', body: makeTestWav(6) })).json()).uploadId;
  return {
    app, gpu, rows, saved, upload,
    shutCutting: () => writeFileSync(gate, ''),
    openCutting: () => rmSync(gate, { force: true }),
    async tab() {
      const { ws, inbox } = await openTab(port);
      const send = (msg) => ws.send(JSON.stringify(msg));
      return {
        send,
        inbox,
        /** What the page was told, in short: every status with its words, and how it ended. */
        heard: () => inbox.all.slice(1).map(({ type, status, code, message, progress }) => {
          const said = message ? ` ${message}${progress === undefined ? '' : ` ${progress}`}` : '';
          return type === 'job.status' ? status + said : type === 'job.error' ? `error ${code}` : type.slice(4);
        }),
        async convert(uploadId, options) {
          const request = { requestId: 'r', codegen: 'm2s', snippet: { selStartSec: 0, selEndSec: 4 }, ...options };
          if (uploadId) send({ type: 'job.create', uploadId, ...request });
          else ws.send(encodeJobCreate(request, makeTestWav(4)));
          return (await inbox.next((m) => m.type === 'job.accepted')).jobId;
        },
        stage: (status, revision = 1) => inbox.next((m) => m.status === status && m.revision === revision && m.type === 'job.status'),
        end: (revision = 1) => inbox.next((m) => m.revision === revision && ['job.result', 'job.error'].includes(m.type)),
      };
    },
  };
}

const LISTENS = ['queued waiting for a free slot …', 'transcribing transcribing the snippet …', 'transcribing listening … 0.5'];
const WRITES = ['generating writing Strudel code …', 'generating writing the notes as code …'];

describe('a conversion, seen from the page', { skip }, () => {
  it('of an uploaded song says every stage in this order, and writes down each change', async () => {
    const s = await stage();
    const tab = await s.tab();
    await tab.convert(await s.upload());
    const result = await tab.end();
    assert.deepEqual(tab.heard(), ['accepted', 'cutting cutting the selected snippet …', ...LISTENS, ...WRITES, 'done', 'result']);
    assert.deepEqual(s.saved, ['queued', 'cutting', 'queued', 'transcribing', 'transcribing + notes + no clip', 'generating', 'done + result']);
    assert.deepEqual(s.rows, ['cut', 'queue', 'transcribe', 'convert', 'check', 'conversion']);
    assert.deepEqual(Object.keys(result.timings), ['cutMs', 'transcribeMs', 'generateMs']);
    assert.deepEqual(result.events, EVENTS);
  });

  it('of a snippet that the browser has cut begins with the waiting', async () => {
    const s = await stage();
    const tab = await s.tab();
    await tab.convert();
    const result = await tab.end();
    assert.deepEqual(tab.heard(), ['accepted', ...LISTENS, ...WRITES, 'done', 'result']);
    assert.deepEqual(s.saved, ['queued + clip', 'transcribing', 'transcribing + notes + no clip', 'generating', 'done + result']);
    assert.deepEqual(s.rows, ['queue', 'transcribe', 'convert', 'check', 'conversion']);
    assert.deepEqual(Object.keys(result.timings), ['transcribeMs', 'generateMs']);
  });

  it('written again or changed in words, it does not listen a second time', async () => {
    const s = await stage();
    const tab = await s.tab();
    const jobId = await tab.convert();
    const { code } = await tab.end();
    s.rows.length = s.saved.length = 0;
    let from = tab.heard().length;
    tab.send({ type: 'job.regenerate', requestId: 'r2', jobId, bpmOverride: 90 });
    assert.equal((await tab.end(2)).tempoBpm, 90);
    assert.deepEqual(tab.heard().slice(from), ['accepted', ...WRITES, 'done', 'result']);
    assert.deepEqual(s.rows, ['convert', 'check', 'rewrite']);
    assert.deepEqual(s.saved, ['generating', 'done + result']);

    from = tab.heard().length;
    s.rows.length = 0;
    tab.send({ type: 'job.regenerate', requestId: 'r3', jobId, code, prompt: 'softer' });
    await tab.end(3);
    assert.deepEqual(tab.heard().slice(from, from + 2), ['accepted', 'generating changing the code …']);
    assert.equal(s.rows.at(-1).split(':')[0], 'change');
    assert.equal(s.gpu.asked.length, 1);
  });

  for (const [name, fails, heard, rows] of [
    ['the song cannot be cut', 'cut', ['accepted', 'cutting cutting the selected snippet …'], ['cut: internal', 'conversion: internal']],
    ['the model breaks off', 'listen', ['accepted', ...LISTENS], ['queue', 'transcribe: gpu_failed', 'conversion: gpu_failed']],
    ['the model hears nothing', 'silence', ['accepted', ...LISTENS], ['queue', 'transcribe', 'conversion: nothing_heard']],
  ]) {
    it(`when ${name}, that is the end, and the next one has its turn`, async () => {
      const s = await stage();
      if (fails === 'listen') s.gpu.fails = 'gpu_failed';
      if (fails === 'silence') s.gpu.events = [];
      const song = fails === 'cut' ? await s.upload() : null;
      if (fails === 'cut') writeFileSync(s.app.uploads.get(song).path, 'no sound');
      const tab = await s.tab();
      await tab.convert(song);
      const { code } = await tab.end();
      assert.deepEqual(tab.heard(), [...heard, `error ${code}`]);
      assert.deepEqual(s.rows, rows);
      assert.equal(s.saved.at(-1), 'error + no clip');
      Object.assign(s.gpu, { fails: null, events: EVENTS });
      const next = await s.tab();
      await next.convert();
      assert.equal((await next.end()).type, 'job.result');
    });
  }

  for (const at of ['cutting', 'queued', 'transcribing', 'generating']) {
    it(`stopped while it is ${at}, it says so at once, nothing follows, and the next one has its turn`, async () => {
      const s = await stage();
      const song = await s.upload();
      if (at === 'cutting') s.shutCutting();
      s.gpu.hold = at === 'queued' || at === 'transcribing';
      const release = at === 'generating' ? holdAi(s.app) : () => {};
      const first = at === 'queued' ? await s.tab() : null;
      if (first) {
        await first.convert();
        await first.stage('transcribing');
      }
      const tab = await s.tab();
      const jobId = await tab.convert(at === 'queued' ? null : song, { codegen: 'm2s+polish' });
      await tab.stage(at);
      if (at === 'transcribing') await until('the model to listen', () => s.gpu.asked.length === 1);
      if (at === 'generating') await until('the AI to be asked', () => s.rows.includes('check'));
      tab.send({ type: 'job.cancel', jobId });
      assert.equal((await tab.end()).code, 'cancelled');
      const told = tab.heard().length;
      s.openCutting();
      s.gpu.hold = false;
      release();
      for (const { answer } of s.gpu.asked) answer();
      const next = await s.tab();
      await next.convert();
      assert.equal((await next.end()).type, 'job.result');
      assert.equal(tab.heard().length, told, 'not a word after the last one');
      assert.equal(s.gpu.asked.length, { cutting: 1, queued: 2, transcribing: 2, generating: 2 }[at], 'nobody listens for somebody who has gone');
      if (at === 'transcribing') assert.ok(s.gpu.asked[0].signal.aborted, 'the model was told');
      // 0.965 of 1 dollar: too much while a job holds 4 cents, and enough when an AI that was broken off has cost 3.
      await until('nobody to hold money', () => s.app.budget.refusal(null, 0.965) === null);
    });
  }

  it('a server that is closed leaves the stage as it is and says nothing', async () => {
    const s = await stage();
    s.gpu.hold = true;
    const tab = await s.tab();
    const jobId = await tab.convert();
    await until('the model to listen', () => s.gpu.asked.length === 1);
    await s.app.jobManager.close();
    const { status, parked, error } = s.app.jobManager.get(jobId);
    assert.deepEqual([status, parked, error], ['transcribing', true, null]);
    assert.deepEqual(s.rows, ['queue', 'transcribe: server_stops']);
    assert.equal(tab.heard().at(-1), 'transcribing listening … 0.5');
  });
});
