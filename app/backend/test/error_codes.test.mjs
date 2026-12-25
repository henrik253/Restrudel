// error_codes.test.mjs — step 1: every fault reaches the visitor as a code the
// page can turn into one clear sentence, and never as raw developer text.
//
// Two halves:
//   1. every code in protocol.mjs has a sentence in the page's ErrorBanner,
//      and the codes an already-loaded page knows are never taken away;
//   2. the codes really travel: a GPU failure and an empty transcription are
//      driven through a real socket against a fake RunPod endpoint.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import WebSocket from 'ws';

import { ERR } from '../src/protocol.mjs';
import { createApp } from '../src/server.mjs';
import { encodeJobCreate, makeTestWav, testConfig } from './helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const BANNER = resolve(HERE, '..', '..', 'frontend', 'src', 'components', 'ErrorBanner.tsx');

/** Pull `{code: 'sentence'}` out of the banner's FRIENDLY table. */
function bannerSentences() {
  const src = readFileSync(BANNER, 'utf8');
  const table = /const FRIENDLY: Record<string, string> = \{([\s\S]*?)\n\};/.exec(src);
  assert.ok(table, 'ErrorBanner.tsx no longer has a FRIENDLY table');
  const out = {};
  for (const m of table[1].matchAll(/^\s{2}([a-z_]+):\s*\n?\s*'((?:[^'\\]|\\.)*)'/gm)) {
    out[m[1]] = m[2];
  }
  const serverWords = /const SERVER_WORDS = new Set\(\[([^\]]*)\]\)/.exec(src);
  assert.ok(serverWords, 'ErrorBanner.tsx no longer has SERVER_WORDS');
  return { sentences: out, serverWords: [...serverWords[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) };
}

describe('every error code becomes one sentence a visitor understands', () => {
  const { sentences, serverWords } = bannerSentences();

  it('covers every code of the protocol', () => {
    const missing = Object.values(ERR).filter((c) => !sentences[c] && !serverWords.includes(c));
    assert.deepEqual(missing, [], `no sentence in ErrorBanner.tsx for: ${missing.join(', ')}`);
  });

  it('writes sentences, not code names', () => {
    for (const [code, sentence] of Object.entries(sentences)) {
      assert.ok(sentence.length > 15, `${code}: too short to help ("${sentence}")`);
      assert.ok(/[.…]$/.test(sentence.trim()), `${code}: not a sentence ("${sentence}")`);
      assert.ok(!sentence.includes('_'), `${code}: shows an identifier ("${sentence}")`);
    }
  });

  it('keeps the codes an already-open page knows (0.9.0-beta)', () => {
    // An old tab keeps running after a deploy. Removing one of these would turn
    // its banner into "Something went wrong" — or worse, into silence.
    const beta = [
      'payload_too_large', 'invalid_wav', 'snippet_out_of_range', 'prompt_too_long',
      'bad_message', 'job_not_found', 'upload_not_found', 'unsupported_media', 'job_busy',
      'rate_limited', 'server_busy', 'transcriber_failed', 'transcriber_unavailable',
      'llm_failed', 'validation_exhausted', 'codegen_failed', 'codegen_unavailable',
      'cancelled', 'internal',
    ];
    const codes = Object.values(ERR);
    for (const code of beta) assert.ok(codes.includes(code), `protocol dropped ${code}`);
  });

  it('names the three new faults', () => {
    assert.equal(ERR.GPU_TIMEOUT, 'gpu_timeout');
    assert.equal(ERR.GPU_FAILED, 'gpu_failed');
    assert.equal(ERR.NOTHING_HEARD, 'nothing_heard');
  });
});

/** A RunPod endpoint that answers /status with whatever the test wants. */
async function fakeRunpod(statusPayload) {
  const server = createServer(async (req, res) => {
    for await (const chunk of req) void chunk; // drain the submitted audio
    const send = (payload) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (req.url.endsWith('/run')) return send({ id: 'gpu-job-1', status: 'IN_QUEUE' });
    if (req.url.includes('/status/')) return send(statusPayload);
    return send({ status: 'CANCELLED' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

/** Run one conversion over a real socket and return the job.error frame. */
async function errorFromGpu(statusPayload) {
  const { server, baseUrl } = await fakeRunpod(statusPayload);
  const app = createApp(testConfig({
    transcriber: 'runpod',
    llm: { provider: 'fake' },
    dataGenDir: join(HERE, 'does-not-exist'), // codegen must never be reached
    runpod: {
      apiKey: 'test-key', endpointId: 'ep123', baseUrl, pollIntervalMs: 5, maxWaitMs: 2000,
    },
  }));
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const ws = new WebSocket(`ws://127.0.0.1:${app.server.address().port}/ws`);
  const frames = [];
  ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
  try {
    await once(ws, 'open');
    ws.send(encodeJobCreate({ requestId: 'e1', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      const error = frames.find((m) => m.type === 'job.error');
      if (error) return error;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`no job.error arrived; frames: ${JSON.stringify(frames)}`);
  } finally {
    ws.close();
    app.close();
    server.close();
  }
}

describe('the codes travel from the GPU to the page', () => {
  it('a failed GPU job arrives as gpu_failed, with a readable sentence', async () => {
    const error = await errorFromGpu({ status: 'FAILED', error: 'CUDA out of memory' });
    assert.equal(error.code, ERR.GPU_FAILED);
    // The shape an older page expects is unchanged: type, code, message.
    assert.equal(error.type, 'job.error');
    assert.equal(typeof error.message, 'string');
    assert.ok(error.message.length > 10, error.message);
  });

  it('a GPU that never finishes arrives as gpu_timeout', async () => {
    const error = await errorFromGpu({ status: 'IN_PROGRESS' });
    assert.equal(error.code, ERR.GPU_TIMEOUT);
  });

  it('a transcription without notes arrives as nothing_heard', async () => {
    const error = await errorFromGpu({
      status: 'COMPLETED',
      output: { events: [], tempo_bpm: 120, model_version: 'v2mix_s42-20260722' },
    });
    assert.equal(error.code, ERR.NOTHING_HEARD);
    assert.match(error.message, /selection/);
  });
});
