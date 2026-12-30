// restart.test.mjs — the server is killed or stopped in every stage of a
// conversion, starts again, and the same job gets its result.
//
// With real processes, because only then is everything gone that was in memory.
// The GPU and the AI are fakes in this process: the GPU works on while the server is
// away, and it counts what it is asked. Every slow step waits until the test has seen
// what it wants to see, so nothing here depends on how fast the machine is.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { runCommand } from '../src/lib/subprocess.mjs';
import { readSteps } from '../src/store.mjs';
import {
  encodeJobCreate, makeTestWav, noSqlite, openTab, pcm16Peak, tempDir, until,
} from './helpers.mjs';

const SERVER = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
const hasFfmpeg = await runCommand('ffmpeg', ['-version'], { timeoutMs: 5000 }).then(() => true, () => false);
const skip = noSqlite || (hasFfmpeg ? false : 'ffmpeg not installed');

const SELECTION = { selStartSec: 0, selEndSec: 4 };
const OUTPUT = {
  events: [
    { onset_s: 0, offset_s: 0.5, pitch: 40, velocity: 90, program: 38, is_drum: false },
    { onset_s: 0.5, offset_s: 0.6, pitch: 36, velocity: 100, program: 128, is_drum: true },
  ],
  tempo_bpm: 120,
};

/** RunPod, which knows nothing of our restarts. The language model answers at the same address. */
async function fakeGpu() {
  const gpu = {
    peaks: [], // the loudest sample of every snippet it was sent
    get runs() { return gpu.peaks.length; },
    asked: [],
    cancelled: [],
    forgotten: new Set(),
    hold: false,
    thinking: false, // the AI, for as long as this is true
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [, , verb, id] = req.url.split('/'); // /endpoint/verb/id
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.url.startsWith('/v1/messages')) {
      while (gpu.thinking && !res.destroyed) await delay(20);
      return send(200, { type: 'message', role: 'assistant', model: 'test', stop_reason: 'end_turn', content: [], usage: {} });
    }
    if (verb === 'run') {
      const { input } = JSON.parse(Buffer.concat(chunks));
      gpu.peaks.push(pcm16Peak(Buffer.from(input.audio_b64, 'base64')));
      return send(200, { id: `gpu-${gpu.runs}`, status: 'IN_QUEUE' });
    }
    if (verb === 'cancel') {
      await delay(500); // the real one is far away: a process that does not wait for the answer is gone by then
      return send(200, gpu.cancelled.push(id));
    }
    gpu.asked.push(id);
    if (gpu.forgotten.has(id)) return send(404, { error: 'job not found' });
    return send(200, gpu.hold ? { status: 'IN_PROGRESS' } : { status: 'COMPLETED', output: OUTPUT });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  gpu.url = `http://127.0.0.1:${server.address().port}`;
  gpu.close = () => server.close();
  return gpu;
}

/** Everything that stays when the server goes: its folder, the GPU, the AI, and the gate before the cutting. */
async function world(env = {}) {
  const dir = tempDir();
  const gpu = await fakeGpu();
  const gate = join(dir, 'gate-cut');
  const ffmpeg = join(dir, 'ffmpeg');
  writeFileSync(ffmpeg, `#!/bin/sh
while [ -e '${gate}' ]; do sleep 0.05; done
exec ffmpeg "$@"
`, { mode: 0o755 });

  let server;
  const w = {
    dir,
    gpu,
    data: join(dir, 'data'),
    shutCutting: () => writeFileSync(gate, ''),
    openCutting: () => rmSync(gate),

    async start() {
      const child = spawn(process.execPath, [SERVER], {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          PATH: process.env.PATH,
          TMPDIR: dir, // what a killed server leaves in there goes with the test
          PORT: '0',
          DATA_DIR: w.data,
          UPLOAD_DIR: '',
          TRANSCRIBER: 'runpod',
          RUNPOD_BASE_URL: gpu.url,
          RUNPOD_ENDPOINT_ID: 'endpoint',
          RUNPOD_API_KEY: 'test',
          RUNPOD_POLL_INTERVAL_MS: '20',
          GPU_AT_ONCE: '1', // so that one can be seen waiting
          ANTHROPIC_API_KEY: 'test',
          ANTHROPIC_BASE_URL: gpu.url,
          DATA_GEN_DIR: '/nonexistent', // no engine to check the code: that is not what takes time here
          FFMPEG_BIN: ffmpeg,
          LIMITS: 'off',
          ...env,
        },
      });
      let log = '';
      child.stderr.on('data', (d) => { log += d; });
      server = { child, exit: once(child, 'exit') };
      await until('the server to start', () => {
        assert.equal(child.exitCode, null, log);
        w.port = /listening on [\d.]+:(\d+)/.exec(log)?.[1];
        return w.port;
      });
    },

    /** @returns {Promise<[number|null, string|null]>} how it ended */
    end(signal) {
      server.child.kill(signal);
      return server.exit;
    },

    async close() {
      server?.child.kill('SIGKILL');
      gpu.close();
    },

    health: async () => (await fetch(`http://127.0.0.1:${w.port}/healthz`)).json(),

    async upload() {
      const res = await fetch(`http://127.0.0.1:${w.port}/api/upload`, { method: 'POST', body: makeTestWav(6) });
      return (await res.json()).uploadId;
    },

    /** Convert a part of an upload, or without one a snippet the browser has cut. */
    async convert(uploadId, options) {
      const tab = await openTab(w.port);
      const request = { requestId: 'r', codegen: 'm2s', snippet: SELECTION, ...options };
      tab.ws.send(uploadId
        ? JSON.stringify({ type: 'job.create', uploadId, ...request })
        : encodeJobCreate(request, makeTestWav(4)));
      const answer = await tab.inbox.next((m) => m.type === 'job.accepted' || m.type === 'job.error');
      return { id: answer.jobId, answer, stage: (status) => tab.inbox.next((m) => m.status === status), tab };
    },

    /** What a page gets that comes back to this job, up to its last word. */
    async comeBack(id) {
      const tab = await openTab(w.port);
      tab.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: id }));
      const last = await tab.inbox.next((m) => m.type === 'job.error' || (m.type === 'job.result' && lastWord(tab, m)));
      tab.close();
      return last;
    },
  };
  /** Not the code from before a rewrite that is still going on. */
  const lastWord = (tab, result) => tab.inbox.all.some((m) => m.status === 'done' && m.revision === result.revision);
  return w;
}

describe('the server goes away in the middle of the work', { skip }, () => {
  for (const signal of ['SIGKILL', 'SIGTERM']) {
    it(`${signal}: every job gets its result, whatever stage it was in`, async () => {
      const w = await world();
      try {
        await w.start();
        assert.equal((await w.health()).storage, 'disk');
        const song = await w.upload();

        const done = await w.convert(song);
        const before = await done.tab.inbox.next((m) => m.type === 'job.result');
        const rewrite = await w.convert(song);
        await rewrite.stage('done');

        w.gpu.thinking = true;
        rewrite.tab.ws.send(JSON.stringify({ type: 'job.regenerate', jobId: rewrite.id, bpmOverride: 90, codegen: 'm2s+polish' }));
        await rewrite.tab.inbox.next((m) => m.status === 'generating' && m.revision === 2);
        const generating = await w.convert(song, { codegen: 'm2s+polish' });
        await generating.stage('generating');

        w.gpu.hold = true;
        const transcribing = await w.convert(song);
        await until('the GPU to work', () => w.gpu.asked.includes('gpu-4'));

        const queued = await w.convert(); // its audio is nowhere but in the store
        w.shutCutting();
        const cutting = await w.convert(song, { peakDb: -12 });
        await cutting.stage('cutting');
        assert.equal(w.gpu.runs, 4);

        const [code] = await w.end(signal);
        assert.equal(code, signal === 'SIGTERM' ? 0 : null);
        assert.deepEqual(w.gpu.cancelled, [], 'the GPU works on');
        assert.equal(readdirSync(join(w.data, 'uploads')).length, 1, 'the song is still there');

        w.gpu.thinking = false;
        w.openCutting();
        w.gpu.hold = false;
        await w.start();

        assert.deepEqual(await w.comeBack(done.id), before);
        const rewritten = await w.comeBack(rewrite.id);
        assert.equal(rewritten.type, 'job.result', JSON.stringify(rewritten));
        assert.equal(rewritten.revision, 2);
        assert.equal(rewritten.tempoBpm, 90, 'with what the visitor asked for');
        assert.equal(rewritten.meta.tempo.heard, 'typed', 'and it is still known that it was typed');
        for (const [stage, { id }] of Object.entries({ generating, transcribing, queued, cutting })) {
          const last = await w.comeBack(id);
          assert.equal(last.type, 'job.result', `${stage}: ${JSON.stringify(last)}`);
          assert.equal(last.jobId, id);
          assert.equal(last.revision, 1);
          assert.deepEqual(last.events, before.events, stage);
        }
        assert.equal(w.gpu.runs, 6, 'six conversions, six runs: the GPU did nothing twice');
        const level = Math.round(10 ** (-12 / 20) * 32767);
        assert.equal(w.gpu.peaks.filter((peak) => Math.abs(peak - level) <= 2).length, 1,
          `cut after the restart, at the level from before it: ${w.gpu.peaks}`);
        const { activeJobs, uploads } = await w.health();
        assert.deepEqual({ activeJobs, uploads }, { activeJobs: 0, uploads: 1 });
        assert.ok(await w.upload(), 'and new work is welcome');
      } finally {
        await w.close();
      }
    });
  }

  it('a job that is there when the server dies a second time is not tried a third time', async () => {
    const w = await world();
    try {
      w.gpu.hold = true;
      await w.start();
      const { id } = await w.convert();
      for (const life of [1, 2]) {
        const asked = w.gpu.asked.length;
        await until(`the GPU to be asked in life ${life}`, () => w.gpu.asked.length > asked);
        await w.end('SIGKILL');
        await w.start();
      }
      const last = await w.comeBack(id);
      assert.equal(last.code, 'interrupted');
      assert.match(last.message, /^The server .*Try it again\.$/, 'a sentence, for pages that do not know the code');
      assert.equal(w.gpu.runs, 1);
      await until('the GPU to be told', () => w.gpu.cancelled.includes('gpu-1'));
      assert.equal((await w.health()).activeJobs, 0);

      // The next conversion is a new one, and works.
      w.gpu.hold = false;
      const next = await w.convert();
      assert.equal((await w.comeBack(next.id)).type, 'job.result');
    } finally {
      await w.close();
    }
  });

  it('a stop is no crash: any number of deploys, one run, and it counts for no visitor again', async () => {
    const w = await world({ LIMITS: 'on', LIMIT_CONVERSIONS_PER_HOUR: '1' });
    try {
      w.gpu.hold = true;
      await w.start();
      const { id } = await w.convert();
      for (const deploy of [1, 2, 3]) {
        const asked = w.gpu.asked.length;
        await until(`the GPU to be asked before deploy ${deploy}`, () => w.gpu.asked.length > asked);
        await w.end('SIGTERM');
        await w.start();
      }
      // The count of this hour began at zero with the start, and the job that went on is not in it.
      const own = await w.convert();
      assert.equal(own.answer.type, 'job.accepted', JSON.stringify(own.answer));
      assert.equal((await w.convert()).answer.code, 'rate_limited');
      w.gpu.hold = false;
      assert.equal((await w.comeBack(id)).type, 'job.result');
      assert.equal((await w.comeBack(own.id)).type, 'job.result');
      assert.equal(w.gpu.runs, 2, 'one for each');
      assert.deepEqual(w.gpu.cancelled, []);
      // And in the numbers it is one conversion that worked, not three that failed.
      const errors = (step) => readSteps(w.data, 0).filter((r) => r.job === id && r.step === step).map((r) => r.error);
      assert.deepEqual(errors('transcribe'), ['server_stops', 'server_stops', 'server_stops', null]);
      assert.deepEqual(errors('conversion'), [null]);
    } finally {
      await w.close();
    }
  });

  it('a crash during the conversion does not count for a later rewrite', async () => {
    const w = await world();
    try {
      w.gpu.hold = true;
      await w.start();
      const { id } = await w.convert();
      await until('the GPU to work', () => w.gpu.asked.length);
      await w.end('SIGKILL');
      w.gpu.hold = false;
      await w.start();
      assert.equal((await w.comeBack(id)).type, 'job.result');

      w.gpu.thinking = true;
      const tab = await openTab(w.port);
      tab.ws.send(JSON.stringify({ type: 'job.regenerate', jobId: id, codegen: 'm2s+polish' }));
      await tab.inbox.next((m) => m.status === 'generating' && m.revision === 2);
      await w.end('SIGKILL');
      w.gpu.thinking = false;
      await w.start();
      const last = await w.comeBack(id);
      assert.equal(last.type, 'job.result', JSON.stringify(last));
      assert.equal(last.revision, 2);
    } finally {
      await w.close();
    }
  });

  it('when the GPU has forgotten the job, it is transcribed again, once', async () => {
    const w = await world();
    try {
      w.gpu.hold = true;
      await w.start();
      const { id } = await w.convert();
      await until('the GPU to work', () => w.gpu.asked.includes('gpu-1'));
      await w.end('SIGKILL');
      w.gpu.forgotten.add('gpu-1');
      w.gpu.hold = false;
      await w.start();
      const last = await w.comeBack(id);
      assert.equal(last.type, 'job.result', JSON.stringify(last));
      assert.equal(w.gpu.runs, 2);
    } finally {
      await w.close();
    }
  });
});

describe('without a data folder a stop ends the work', { skip: hasFfmpeg ? false : 'ffmpeg not installed' }, () => {
  it('the GPU is told, the song is deleted, and the next start knows nothing', async () => {
    const w = await world({ DATA_DIR: '' });
    try {
      w.gpu.hold = true;
      await w.start();
      assert.equal((await w.health()).storage, 'memory');
      const { id } = await w.convert(await w.upload());
      await until('the GPU to work', () => w.gpu.asked.length);
      const folder = join(w.dir, 'restrudel-uploads');
      assert.equal(readdirSync(folder).length, 1);

      assert.deepEqual(await w.end('SIGTERM'), [0, null]);
      assert.deepEqual(w.gpu.cancelled, ['gpu-1'], 'before the process ends, not some time later');
      assert.ok(!existsSync(folder));

      await w.start();
      assert.equal((await w.comeBack(id)).code, 'job_not_found');
    } finally {
      await w.close();
    }
  });
});
