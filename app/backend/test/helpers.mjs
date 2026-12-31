// helpers.mjs — shared test utilities.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach } from 'node:test';
import vm from 'node:vm';
import WebSocket from 'ws';
import { loadConfig } from '../src/config.mjs';
import { parseWavHeader } from '../src/protocol.mjs';
import { rebuilt } from '../src/sandbox/answer.mjs';
import { engineBundle } from '../src/sandbox/bundle.mjs';

/**
 * Locate a data_gen with installed node_modules. In a git worktree the
 * checkout's own data_gen has no node_modules — fall back to the main
 * checkout (worktrees live at <repo>/.claude/worktrees/<name>).
 */
export function findDataGenDir() {
  const base = loadConfig({}).repoRoot;
  const candidates = [
    process.env.DATA_GEN_DIR,
    join(base, 'data_gen'),
    resolve(base, '..', '..', '..', 'data_gen'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (existsSync(join(dir, 'strudel_eval.mjs')) && existsSync(join(dir, 'node_modules', '@strudel', 'core'))) {
      return dir;
    }
  }
  return null;
}

let evaluate; // of guest.mjs. Taken once: the engine puts a function of its own under this name
/**
 * What `code` plays in its first `bars` bars, like readNotes in llm/validate.mjs. The same
 * engine reads it, but without the sandbox around it: for hundreds of codes, and only for
 * those that a test has written itself.
 */
export async function hear(code, bars) {
  if (!evaluate) {
    const context = vm.createContext({});
    vm.runInContext(engineBundle(findDataGenDir()), context);
    ({ evaluate } = context);
  }
  const played = rebuilt(JSON.parse(await evaluate(code, bars)));
  if (!played.ok) throw new Error(`${played.error}\n${code}`);
  return played;
}

export function testConfig(overrides = {}) {
  const config = loadConfig({});
  return {
    ...config,
    ...overrides,
    llm: { ...config.llm, ...(overrides.llm ?? {}) },
    limits: { ...config.limits, ...(overrides.limits ?? {}) },
    // A folder of its own for every app: UploadStore.close() removes the whole
    // folder, and on the shared default the test files, which run at the same
    // time, delete each other's uploads in the middle of a job.
    uploads: {
      ...config.uploads,
      dir: join(tmpdir(), `restrudel-uploads-${randomUUID()}`),
      ...(overrides.uploads ?? {}),
    },
    // The settings of the GPU model, also for a test that makes its transcriber itself.
    runpod: { ...loadConfig({ TRANSCRIBER: 'runpod' }).runpod, ...(overrides.runpod ?? {}) },
  };
}

/** Synthetic 16 kHz mono PCM16 WAV of `seconds` of a 440 Hz sine. */
export function makeTestWav(seconds, sampleRate = 16000) {
  const n = Math.round(seconds * sampleRate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000), 44 + i * 2);
  }
  return buf;
}

/** The loudest sample of a PCM16 WAV, as int16 magnitude. */
export function pcm16Peak(wav) {
  const header = parseWavHeader(wav);
  const dataOffset = wav.length - header.dataBytes;
  let peak = 0;
  for (let o = dataOffset; o + 2 <= wav.length; o += 2) {
    const a = Math.abs(wav.readInt16LE(o));
    if (a > peak) peak = a;
  }
  return peak;
}

/** Frame a binary job.create message: [u32 headerLen][JSON][wav]. */
export function encodeJobCreate(header, wav) {
  const json = Buffer.from(JSON.stringify({ type: 'job.create', ...header }), 'utf8');
  const frame = Buffer.alloc(4 + json.length + wav.length);
  frame.writeUInt32BE(json.length, 0);
  json.copy(frame, 4);
  wav.copy(frame, 4 + json.length);
  return frame;
}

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

/** A browser tab: one socket, with its hello already read. `protocol`: not there for a page from before December 2026. */
export async function openTab(port, { protocol, address } = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${protocol ? `?protocol=${protocol}` : ''}`, {
    headers: address ? { 'x-forwarded-for': address } : {},
  });
  const inbox = attachInbox(ws);
  await once(ws, 'open');
  await inbox.next((m) => m.type === 'hello');
  return { ws, inbox, close: () => ws.close() };
}

/** Wait until it is so. A fixed pause is too short on a busy machine and too long on any other. */
export async function until(what, isSo, timeoutMs = 30_000) {
  for (const end = Date.now() + timeoutMs; !(await isSo());) {
    if (Date.now() > end) throw new Error(`timeout while waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * `const closing = closeAfterEach()`: what goes through closing() is closed when
 * the test is over, also when it has failed. A server that is left behind keeps
 * the process alive, and the run never ends.
 */
export function closeAfterEach() {
  const open = new Set();
  afterEach(async () => {
    for (const one of open) {
      open.delete(one);
      await one.close();
    }
  });
  return (one) => {
    open.add(one);
    return one;
  };
}

const tempDirs = [];
process.on('exit', () => { for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true }); });

/** An empty folder for one test, deleted when the test file is through. */
export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'restrudel-test-'));
  tempDirs.push(dir);
  return dir;
}

/** `skip` for the tests that need the disk: without node:sqlite the server works from memory. */
export const noSqlite = process.getBuiltinModule?.('node:sqlite')
  ? false
  : `Node ${process.version} has no node:sqlite, so there is no store to test`;

/**
 * Lets the AI of an app answer only after the function that this gives back was called: so a
 * test can hold a conversion in the stage "generating" until it has seen what it wants to see.
 */
export function holdAi(app) {
  const { llm } = app.jobManager;
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  app.jobManager.llm = {
    async complete(system, prompt, options) {
      await new Promise((resolve, reject) => {
        opened.then(resolve);
        options.signal?.addEventListener('abort', () => reject(new Error('Request was aborted.')));
      });
      return llm.complete(system, prompt, options);
    },
  };
  return open;
}

/**
 * An endpoint of RunPod in this process. `runs` are the snippets it was sent, in order; each has the
 * `endpoint` and the `input` of the request. What it answers about one stands in `status`: a test writes
 * 'IN_PROGRESS', 'COMPLETED' or an HTTP error like 503 into it. New ones begin with `gpu.begins`. While `gpu.taking` is a
 * promise, a snippet has arrived and nobody knows its id yet.
 */
export async function fakeRunpod({ output }) {
  const gpu = { runs: [], cancelled: [], begins: 'COMPLETED', asked: 0 };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [, endpoint, verb, id] = req.url.split('/');
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (verb === 'run') {
      gpu.runs.push({ endpoint, input: JSON.parse(Buffer.concat(chunks)).input, status: gpu.begins, asked: 0 });
      const id = String(gpu.runs.length - 1);
      await gpu.taking;
      return send(200, { id, status: 'IN_QUEUE' });
    }
    if (verb === 'cancel') return send(200, gpu.cancelled.push(Number(id)));
    const run = gpu.runs[id];
    run.asked += 1;
    if (typeof run.status === 'number') return send(run.status, { error: 'told to be away' });
    return send(200, { status: run.status, delayTime: 0, executionTime: 1000, ...(run.status === 'COMPLETED' ? { output } : {}) });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  gpu.url = `http://127.0.0.1:${server.address().port}`;
  gpu.close = () => server.close();
  return gpu;
}
