// paper_server.test.ts — what the paper page (src/sketch/) is told while the
// Restrudel server works: how far it is, in words and steps, and each result
// and each problem exactly once. The rules of the connection itself are tested
// in conversion.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';

import { Conversion } from '../src/lib/conversion.ts';
import type { ConverterState } from '../src/sketch/converter.ts';
import { Server } from '../src/sketch/server.ts';
import { fakeIndexedDb } from './fake_idb.ts';
import { fakeSession } from './fake_session.ts';
import { FakeSocket } from './fake_socket.ts';

const { elise } = JSON.parse(readFileSync(new URL('./fixtures/results.json', import.meta.url), 'utf8'));
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const PART = { start: 12.5, end: 20.5 };
const SOUND = { duration: 180 } as AudioBuffer;

const open: Conversion[] = [];
beforeEach(() => { fakeIndexedDb(); fakeSession(); });
afterEach(() => open.splice(0).forEach((conversion) => conversion.close()));

/** The page with a song, and the connection and the upload under the test's control. */
async function openPage() {
  let socket!: FakeSocket;
  const uploads: { progress: (x: number) => void; done: (id: string) => Promise<void>; fail: () => Promise<void> }[] = [];
  const conversion = new Conversion({
    url: 'ws://test/ws',
    openSocket: (url) => (socket = new FakeSocket(url)) as unknown as WebSocket,
    upload: (file, { onProgress } = {}) => new Promise((resolve, reject) => {
      uploads.push({
        progress: (x) => onProgress?.(x),
        done: (uploadId) => {
          resolve({ uploadId, durationSec: 180, filename: file.name, bytes: file.size });
          return settle();
        },
        fail: () => {
          reject({ code: 'cancelled' });
          return settle();
        },
      });
    }),
  });
  open.push(conversion);
  const page = new Server(conversion);
  const told: ConverterState[] = [];
  page.subscribe(() => told.push(page.getState()));
  page.open();
  socket.accept();
  await settle();
  const say = async (msg: object) => { socket.deliver(msg); await settle(); };
  const sent = (type: string) => socket.sent.map((m) => JSON.parse(String(m))).filter((m) => m.type === type);
  return {
    page, uploads, told, say, sent,
    /** Where the page is: the step, what it says, and whether somebody works. */
    get now() { const { step, said, working } = page.getState(); return [step, said, working]; },
    accept: (jobId: string) => say({
      type: 'job.accepted', requestId: sent('job.create').at(-1).requestId, jobId, revision: 1, status: 'queued',
    }),
    status: (jobId: string, status: string) => say({ type: 'job.status', jobId, revision: 1, status }),
    result: (jobId: string) => say({ type: 'job.result', jobId, revision: 1, codegen: 'm2s', timings: {}, ...elise }),
    fail: (jobId: string, code: string, message = 'for developers') => say({ type: 'job.error', jobId, revision: 1, code, message }),
  };
}

/** The same, with the song on the server and a conversion under way. */
async function converting(jobId = 'job-1') {
  const p = await openPage();
  p.page.pick(new File(['la'], 'song.mp3'));
  await p.uploads[0].done('up-1');
  p.page.convert(PART, SOUND);
  await p.accept(jobId);
  return p;
}

test('the way from the song to the code, step by step', async () => {
  const p = await openPage();
  assert.deepEqual(p.now, [null, null, false]);
  p.page.pick(new File(['la'], 'song.mp3'));
  p.uploads[0].progress(0.4);
  assert.equal(p.page.getState().sending, 0.4);
  assert.equal(p.page.getState().file?.name, 'song.mp3');
  await p.uploads[0].done('up-1');
  assert.equal(p.page.getState().sending, null);

  p.page.convert(PART, SOUND);
  assert.deepEqual(p.now, [null, 'Asking the server', true]);
  await p.accept('job-1');
  assert.deepEqual(p.now, [null, 'Waiting for a free place', true]);
  for (const [status, step] of [['cutting', 0], ['transcribing', 1], ['generating', 2]] as const) {
    await p.status('job-1', status);
    assert.deepEqual(p.now, [step, null, true]);
  }
  await p.status('job-1', 'done');
  assert.equal(p.page.getState().working, true, 'the server says "done" before it sends the code');
  assert.equal(p.page.getState().piece, null);
  await p.result('job-1');
  assert.deepEqual(p.now, [null, null, false]);

  const piece = p.page.getState().piece!;
  assert.deepEqual([piece.id, piece.part, piece.code, piece.written], ['job-1/1', PART, elise.code, null]);
  assert.equal(piece.drawn.notes.length, elise.events.length);
  const seconds = piece.heard.bars * piece.heard.beat * 60 / piece.heard.bpm;
  assert.ok(Math.abs(seconds - 8) < 0.01, `the loop of the recording is the marked part, not ${seconds} s`);
});

test('a result is one piece, however often the page asks, and it stays while the next one is made', async () => {
  const p = await converting();
  await p.result('job-1');
  const { piece } = p.page.getState();
  assert.equal(p.page.getState().piece, piece);
  p.page.convert({ start: 30, end: 36 }, SOUND);
  await p.accept('job-2');
  await p.status('job-2', 'transcribing');
  assert.equal(p.page.getState().piece, piece);
  assert.deepEqual(p.page.getState().part, { start: 30, end: 36 });
  await p.result('job-2');
  assert.notEqual(p.page.getState().piece, piece);
  assert.deepEqual(p.page.getState().piece?.part, { start: 30, end: 36 });
});

test('after a reconnect the server sends its result once more: what was typed into the code stays', async () => {
  const p = await converting();
  await p.result('job-1');
  const piece = p.page.getState().piece!;
  piece.code = 'note("c e g")'; // as page.js does it
  await p.result('job-1');
  assert.equal(p.page.getState().piece, piece);
  assert.equal(p.page.getState().piece?.code, 'note("c e g")');
});

test('a part that cannot even be sent: the page hears why before the work looks finished', async () => {
  const p = await openPage();
  p.page.pick(new File(['la'], 'song.mp3'));
  await p.uploads[0].fail();
  const before = p.told.length;
  p.page.convert(PART, SOUND); // so the browser has to cut it, and Node cannot
  await settle();
  assert.match(p.page.getState().problem!.text, /could not be read|prepare/i);
  assert.equal(p.page.getState().working, false);
  const silent = p.told.slice(before).filter(({ working, problem }) => !working && !problem);
  assert.equal(silent.length, 0, 'else it goes back to marking without a word');
});

test('every problem is told once, in the words of this page', async () => {
  const p = await converting();
  await p.status('job-1', 'error');
  assert.equal(p.page.getState().working, true, '"failed" comes before the reason');
  await p.fail('job-1', 'gpu_failed');
  const first = p.page.getState().problem;
  assert.match(first!.text, /^Listening broke off at this part\./);
  assert.equal(p.page.getState().working, false);
  assert.equal(p.page.getState().problem, first, 'the same one, so the page shows it once');

  p.page.convert(PART, SOUND);
  assert.equal(p.page.getState().problem, null, 'gone with the next try');
  await p.accept('job-2');
  await p.fail('job-2', 'gpu_failed');
  assert.notEqual(p.page.getState().problem, first, 'a new problem, although it reads the same');

  for (const [code, words] of [
    ['nothing_heard', /^No clear notes in this part\./], // this page's own words
    ['server_busy', /^Many conversions/], // the server's
    ['forbidden_origin', /not allowed to use the Restrudel server/], // those of the earlier page
    ['of_tomorrow', /^Something went wrong\. Many conversions/], // nobody's
  ] as const) {
    p.page.convert(PART, SOUND);
    await p.accept(code);
    await p.fail(code, code, 'Many conversions are running right now.');
    assert.match(p.page.getState().problem!.text, words);
  }
});

test('what the visitor has stopped is no problem', async () => {
  const p = await converting();
  p.page.stop();
  assert.deepEqual(p.sent('job.cancel').map((m) => m.jobId), ['job-1']);
  await p.fail('job-1', 'cancelled');
  assert.deepEqual([p.page.getState().working, p.page.getState().problem], [false, null]);
});

test('a song the server has lost goes up again: the page says so, and no problem', async () => {
  const p = await converting();
  await p.fail('job-1', 'upload_not_found');
  p.uploads[1].progress(0.25);
  assert.deepEqual(p.now, [null, 'Sending your song again, 25 %', true]);
  assert.equal(p.page.getState().problem, null);
  await p.uploads[1].done('up-2');
  assert.deepEqual(p.now, [null, 'Asking the server', true]);
});

test('an example says which part to mark, and nobody has to wait for a piece that is there already', async () => {
  const p = await openPage();
  assert.equal(p.page.getState().marked, null);
  p.page.pick(new File(['la'], 'Für Elise.mp3'), 'example:fur-elise');
  assert.equal(p.uploads.length, 0);
  assert.deepEqual(p.page.getState().marked, { start: 0, end: 10 });
  p.page.convert(PART, SOUND);
  await p.say({ type: 'job.accepted', requestId: p.sent('job.create').at(-1).requestId, jobId: 'job-1', revision: 1, status: 'done' });
  assert.equal(p.page.getState().working, true, 'the piece comes with the next message');
  await p.say({ type: 'job.result', jobId: 'job-1', revision: 1, codegen: 'm2s', timings: {}, madeAt: 1, ...elise });
  assert.equal(p.page.getState().piece?.ready, true);
  assert.equal(p.page.getState().working, false);

  p.page.pick(new File(['la'], 'mine.mp3'));
  assert.equal(p.page.getState().marked, null);
  await p.uploads[0].done('up-1');
  p.page.convert(PART, SOUND);
  await p.accept('job-2');
  await p.result('job-2');
  assert.equal(p.page.getState().piece?.ready, false);
});

test('without a song there is nothing left: no part, no piece, no problem', async () => {
  const p = await converting();
  await p.result('job-1');
  p.page.forget();
  const { file, part, piece, problem, stage, job } = p.page.getState();
  assert.deepEqual([file, part, piece, problem, stage, job], [null, null, null, null, 'idle', '']);
});
