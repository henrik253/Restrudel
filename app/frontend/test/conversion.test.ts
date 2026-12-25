// conversion.test.ts — the rules and the races of lib/conversion.ts, each with
// the connection, the upload, the cut and the device under the test's control.
//
// The promise behind most of them: whatever is late, lost, stopped or picked
// twice, the page never shows the code of another song, and never ends in a
// message where the app could have helped itself.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Conversion, type ConversionState, type ConvertRequest } from '../src/lib/conversion.ts';
import { KEEP_TTL_MS } from '../src/lib/keep.ts';
import { codeOf, redoes, TYPED, undoes } from '../src/lib/versions.ts';
import { fakeIndexedDb } from './fake_idb.ts';
import { fakeSession, noSession } from './fake_session.ts';
import { FakeSocket } from './fake_socket.ts';

type Message = Record<string, unknown> & { type: string };

const song = (name: string) => new File(['la la la'], name, { type: 'audio/mpeg' });
/** Enough turns for the fake IndexedDB and every promise behind it. */
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

const REQUEST: ConvertRequest = {
  selection: { start: 12.5, end: 22.5 },
  prompt: 'only drums',
  codegen: 'm2s+polish',
  model: 'auto',
  peakDb: -6,
  audioBuffer: { duration: 180 } as AudioBuffer,
  maxWavBytes: 1000,
};

interface Upload {
  file: File;
  aborted: () => boolean;
  progress: (fraction: number) => void;
  done: (uploadId: string) => Promise<void>;
  fail: () => Promise<void>;
}

const pages: Conversion[] = [];
let device: ReturnType<typeof fakeIndexedDb>;
let tab: ReturnType<typeof fakeSession>;
beforeEach(() => {
  device = fakeIndexedDb();
  tab = fakeSession();
});
// Otherwise a failing test leaves its timers behind and the run never ends.
afterEach(() => pages.splice(0).forEach((page) => page.close()));

/**
 * One page with its connection open, unless `connected` is false. `twice`: put
 * up, taken down and put up again at once, as React's strict mode does it.
 */
async function openPage({ connected = true, twice = false, wavBytes = 8 } = {}) {
  const sockets: FakeSocket[] = [];
  const uploads: Upload[] = [];
  const cuts: { req: ConvertRequest; done: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const page = new Conversion({
    url: 'ws://test/ws',
    openSocket: (url) => {
      sockets.push(new FakeSocket(url));
      return sockets.at(-1) as unknown as WebSocket;
    },
    upload: (file, { signal, onProgress } = {}) => new Promise((resolve, reject) => {
      uploads.push({
        file,
        aborted: () => signal?.aborted ?? false,
        progress: (fraction) => onProgress?.(fraction),
        done: (uploadId) => {
          resolve({ uploadId, durationSec: 180, filename: file.name, bytes: file.size });
          return settle();
        },
        fail: () => {
          reject({ code: 'cancelled', message: 'no connection' });
          return settle();
        },
      });
    }),
    cut: (req) => new Promise((resolve, reject) => {
      cuts.push({
        req,
        done: () => { resolve(new Uint8Array(wavBytes).fill(7).buffer); return settle(); },
        fail: () => { reject(new Error('no memory')); return settle(); },
      });
    }),
  });
  pages.push(page);
  const seen: ConversionState[] = [];
  page.subscribe(() => seen.push(page.getState()));
  page.open();
  if (twice) {
    page.close();
    page.open();
  }
  if (connected) sockets.at(-1)!.accept();
  await settle();

  const messages = () => sockets.flatMap((s) => s.sent).map(read).filter((m) => m.type !== 'ping');
  return {
    page,
    sockets,
    uploads,
    cuts,
    /** Every state the page has been in. */
    seen,
    messages,
    ofType: (type: string) => messages().filter((m) => m.type === type),
    /** The server speaks, on the newest connection. */
    server: async (msg: object) => { sockets.at(-1)!.deliver(msg); await settle(); },
    get state() { return page.getState(); },
  };
}

/** What went over the wire, with the sound as a number of bytes. */
function read(data: unknown): Message {
  if (typeof data === 'string') return JSON.parse(data);
  const bytes = new Uint8Array(data as ArrayBuffer);
  const length = new DataView(bytes.buffer).getUint32(0, false);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
  return { ...header, wavBytes: bytes.length - 4 - length };
}

type Page = Awaited<ReturnType<typeof openPage>>;

/** The server takes the newest request under this name. */
const accept = (p: Page, jobId: string) => p.server({
  type: 'job.accepted', requestId: p.ofType('job.create').at(-1)!.requestId, jobId, revision: 1, status: 'queued',
});
const result = (jobId: string, revision = 1) => ({
  type: 'job.result', jobId, revision, code: `code of ${jobId}`, codegen: 'm2s', tempoBpm: 120, events: [], timings: {},
});

/** The page tries again by itself, and this time the server is there. */
async function nextConnection(p: Awaited<ReturnType<typeof openPage>>) {
  const before = p.sockets.length;
  // The first wait is 500 ms.
  for (let i = 0; i < 100 && p.sockets.length === before; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(p.sockets.length, before + 1, 'the page has not tried again');
  p.sockets.at(-1)!.accept();
  await settle();
}

test('a song goes up as soon as it is picked, and a conversion only names it', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  assert.equal(p.uploads[0].file.name, 'one.mp3');
  p.uploads[0].progress(0.4);
  assert.equal(p.state.track.progress, 0.4);
  await p.uploads[0].done('up-1');
  assert.deepEqual(
    [p.state.track.uploadId, p.state.track.durationSec, p.state.track.progress], ['up-1', 180, null]);

  assert.equal(await p.page.convert(REQUEST), null);
  const [create] = p.ofType('job.create');
  assert.ok(create.requestId);
  assert.deepEqual({ ...create, requestId: 'x' }, {
    type: 'job.create', requestId: 'x', uploadId: 'up-1', snippet: { selStartSec: 12.5, selEndSec: 22.5 },
    prompt: 'only drums', codegen: 'm2s+polish', model: 'auto', peakDb: -6,
  });
  assert.equal(p.cuts.length, 0, 'the server cuts');
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  assert.equal(p.state.job.result?.code, 'code of job-1');
});

test('while the song is still going up, the selection is cut here and sent along', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  const converting = p.page.convert(REQUEST);
  assert.equal(p.state.preparing, true);
  await p.cuts[0].done();
  assert.equal(await converting, null);
  assert.equal(p.state.preparing, false);
  const [create] = p.ofType('job.create');
  assert.equal(create.wavBytes, 8);
  assert.equal(create.uploadId, undefined);
  assert.equal(create.peakDb, -6);
  assert.deepEqual(create.snippet, {
    selStartSec: 12.5, selEndSec: 22.5, sourceName: 'one.mp3', sourceDurationSec: 180,
  });
});

test('an upload that failed is no dead end either', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].fail();
  assert.deepEqual([p.state.track.failed, p.state.track.progress], [true, null]);
  void p.page.convert(REQUEST);
  await p.cuts[0].done();
  assert.equal(p.ofType('job.create')[0].wavBytes, 8);
});

test('what cannot be sent is answered to the page, and nothing goes out', async () => {
  const p = await openPage({ wavBytes: 1001 });
  p.page.pick(song('one.mp3'));
  assert.equal((await p.page.convert({ ...REQUEST, audioBuffer: null }))?.code, 'prepare_failed', 'not decoded yet');
  const tooLarge = p.page.convert(REQUEST);
  await p.cuts[0].done();
  assert.equal((await tooLarge)?.code, 'payload_too_large');
  const broken = p.page.convert(REQUEST);
  await p.cuts[1].fail();
  assert.equal((await broken)?.code, 'prepare_failed');
  assert.equal(p.state.preparing, false);
  assert.deepEqual(p.ofType('job.create'), []);
});

test('a second tap starts nothing, at no moment of a conversion', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  void p.page.convert(REQUEST);
  void p.page.convert(REQUEST); // still cutting
  assert.equal(p.cuts.length, 1);
  await p.cuts[0].done();
  void p.page.convert(REQUEST); // sent, no answer yet
  await accept(p, 'job-1');
  void p.page.convert(REQUEST); // running
  assert.equal(p.cuts.length, 1);
  assert.equal(p.ofType('job.create').length, 1);
});

test('without a connection the page says so instead of waiting', async () => {
  const p = await openPage({ connected: false });
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  await p.page.convert(REQUEST);
  assert.equal(p.state.job.error?.code, 'disconnected');
  assert.equal(p.state.job.pendingRequestId, null);
});

// ---------------------------------------------------------------- a song the server has forgotten

/** Converting a song the server has just lost; `inJob`: it notices while cutting. */
async function lostUpload({ inJob = false } = {}) {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  const { requestId } = p.ofType('job.create')[0];
  if (inJob) await accept(p, 'job-1');
  await p.server({
    type: 'job.error', code: 'upload_not_found', message: 'gone', ...(inJob ? { jobId: 'job-1' } : { requestId }),
  });
  return p;
}

for (const inJob of [false, true]) {
  test(`a song the server has lost is sent again and converted, without a word (${inJob ? 'in the job' : 'at once'})`, async () => {
    const p = await lostUpload({ inJob });
    assert.equal(p.state.repairing, true);
    assert.equal(p.uploads.length, 2);
    assert.equal(p.uploads[1].file, p.uploads[0].file);
    assert.equal(p.state.track.uploadId, null, 'the old id is worth nothing');
    await p.uploads[1].done('up-2');
    assert.equal(p.state.repairing, false);
    const again = p.ofType('job.create')[1];
    assert.equal(again.uploadId, 'up-2');
    assert.deepEqual(again.snippet, { selStartSec: 12.5, selEndSec: 22.5 });
    assert.deepEqual(
      p.seen.filter((s) => s.job.error && !s.repairing), [], 'the error is never on the screen, not even for one drawing');
  });

  test(`"stop" while the song goes up again leaves neither a job nor an error (${inJob ? 'in the job' : 'at once'})`, async () => {
    const p = await lostUpload({ inJob });
    p.page.cancel();
    assert.deepEqual([p.state.repairing, p.state.job.error, p.state.job.status], [false, null, 'idle']);
    await p.uploads[1].done('up-2');
    assert.equal(p.ofType('job.create').length, 1, 'it does not start by itself any more');
    assert.equal(p.state.track.uploadId, 'up-2', 'but the song is there for the next one');
  });
}

test('a song is sent again once, not for ever', async () => {
  const p = await lostUpload();
  await p.uploads[1].done('up-2');
  await p.server({
    type: 'job.error', code: 'upload_not_found', message: 'gone', requestId: p.ofType('job.create')[1].requestId,
  });
  assert.equal(p.uploads.length, 2);
  assert.deepEqual([p.state.repairing, p.state.job.error?.code], [false, 'upload_not_found']);

  // The next song has its own go.
  p.page.pick(song('two.mp3'));
  await p.uploads[2].done('up-3');
  void p.page.convert(REQUEST);
  await p.server({
    type: 'job.error', code: 'upload_not_found', message: 'gone', requestId: p.ofType('job.create')[2].requestId,
  });
  assert.equal(p.state.repairing, true);
});

test('when the song does not get through a second time, the selection is cut here', async () => {
  const p = await lostUpload();
  await p.uploads[1].fail();
  assert.equal(p.state.repairing, true, 'still on it');
  await p.cuts[0].done();
  assert.equal(p.ofType('job.create')[1].wavBytes, 8);
  assert.equal(p.state.repairing, false);
});

test('when that fails too, the page ends with an answer', async () => {
  const p = await lostUpload();
  await p.uploads[1].fail();
  await p.cuts[0].fail();
  assert.deepEqual([p.state.repairing, p.state.preparing, p.state.job.error?.code], [false, false, 'prepare_failed']);
});

test('another song during the repair: the old selection is not converted', async () => {
  const p = await lostUpload();
  p.page.pick(song('two.mp3'));
  assert.equal(p.uploads[1].aborted(), true);
  await p.uploads[1].done('up-2');
  assert.equal(p.ofType('job.create').length, 1);
  assert.deepEqual([p.state.repairing, p.state.track.file?.name, p.state.track.uploadId], [false, 'two.mp3', null]);
});

// ---------------------------------------------------------------- stopping, and other songs

test('a second file while the first is going up: the late answer of the first is dropped', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  p.page.pick(song('two.mp3'));
  assert.equal(p.uploads[0].aborted(), true);
  p.uploads[0].progress(0.9);
  assert.equal(p.state.track.progress, 0);
  await p.uploads[0].done('up-1');
  assert.equal(p.state.track.uploadId, null);
  await p.uploads[1].done('up-2');
  assert.deepEqual([p.state.track.file?.name, p.state.track.uploadId], ['two.mp3', 'up-2']);
  assert.equal((device.data.get('current') as { uploadId: string }).uploadId, 'up-2');
});

test('"stop" before the server has named the job: it is cancelled when it does', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  p.page.cancel();
  assert.equal(p.state.job.status, 'idle');
  assert.deepEqual(p.ofType('job.cancel'), [], 'it has no name yet');
  await accept(p, 'job-1');
  assert.deepEqual(p.ofType('job.cancel').map((m) => m.jobId), ['job-1']);
  assert.equal(p.state.job.jobId, null);
  assert.equal(tab.map.has('restrudel.job'), false, 'and a reload does not come back to it');
});

test('"stop" for a running job is asked of the server, and its answer ends it', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  assert.ok(tab.map.has('restrudel.job'));
  p.page.cancel();
  assert.deepEqual(p.ofType('job.cancel').map((m) => m.jobId), ['job-1']);
  assert.equal(p.state.job.status, 'queued', 'its place is still taken');
  await p.server({ type: 'job.error', jobId: 'job-1', revision: 1, code: 'cancelled', message: 'stopped' });
  assert.equal(p.state.job.error?.code, 'cancelled');
  assert.equal(tab.map.has('restrudel.job'), false);
});

test('"stop" without a connection: the page lets go at once, and the server hears of it later', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  void p.page.convert(REQUEST);
  await accept(p, 'job-2');

  p.sockets.at(-1)!.drop();
  p.page.cancel();
  assert.equal(p.state.job.status, 'done', 'the result of the selection before is back');
  assert.equal(p.state.job.jobId, 'job-1');
  assert.match(tab.map.get('restrudel.job')!, /job-1/, 'also for a reload');
  assert.deepEqual(p.ofType('job.cancel'), [], 'nobody could hear it');

  await nextConnection(p);
  assert.deepEqual(p.messages().slice(-2), [
    { type: 'job.cancel', jobId: 'job-2' }, { type: 'job.subscribe', jobId: 'job-1' },
  ]);
  p.sockets.at(-1)!.drop();
  await nextConnection(p);
  assert.equal(p.ofType('job.cancel').length, 1, 'once is enough');
});

test('"replace file" without a connection: the old job is stopped with the next one', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  p.sockets.at(-1)!.drop();
  p.page.replace();
  assert.equal(tab.map.has('restrudel.job'), false);
  await nextConnection(p);
  assert.deepEqual(p.ofType('job.cancel').map((m) => m.jobId), ['job-1']);
  assert.deepEqual(p.ofType('job.subscribe'), []);
});

test('a "stop" that got lost with its connection is said again', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  p.page.cancel(); // sent, but the line is dead already and nobody has noticed
  p.sockets.at(-1)!.drop();
  await nextConnection(p);
  assert.deepEqual(p.messages().slice(-2), [
    { type: 'job.cancel', jobId: 'job-1' }, { type: 'job.subscribe', jobId: 'job-1' },
  ]);
  await p.server({ type: 'job.error', jobId: 'job-1', revision: 1, code: 'cancelled', message: 'stopped' });
  assert.equal(p.state.job.status, 'error');
});

test('a "stop" that came too late does not stop the next rewrite', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  p.page.cancel();
  await p.server(result('job-1')); // the server was faster
  p.page.regenerate({});
  p.sockets.at(-1)!.drop();
  await nextConnection(p);
  assert.equal(p.ofType('job.cancel').length, 1, 'only the first one');
});

test('"stop" while the browser is cutting: nothing is sent at all', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  const converting = p.page.convert(REQUEST);
  p.page.cancel();
  await p.cuts[0].done();
  assert.equal(await converting, null);
  assert.deepEqual(p.ofType('job.create'), []);
  assert.equal(p.state.preparing, false);
});

test('"replace file" takes the song off the page and the device, and the job with it', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  p.page.replace();
  await settle();
  assert.deepEqual(p.ofType('job.cancel').map((m) => m.jobId), ['job-1']);
  assert.equal(p.state.track.file, null);
  assert.equal(device.data.size, 0);
  assert.equal(tab.map.size, 0);
  await p.server(result('job-1'));
  assert.equal(p.state.job.result, null, 'what still arrives belongs to nobody');
});

test('a new song takes the result of the old one away', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  p.page.pick(song('two.mp3'));
  assert.deepEqual([p.state.job.result, p.state.job.jobId, p.state.job.status], [null, null, 'idle']);
});

test('"write it again" is about the result on the screen, also after a newer selection has failed', async () => {
  const p = await openPage();
  p.page.regenerate({ prompt: 'slower' });
  assert.deepEqual(p.messages(), [], 'nothing to write again yet');
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  void p.page.convert(REQUEST);
  await accept(p, 'job-2');
  await p.server({ type: 'job.error', jobId: 'job-2', revision: 1, code: 'nothing_heard', message: 'silence' });
  p.page.regenerate({ prompt: 'slower', bpmOverride: 90 });
  const [again] = p.ofType('job.regenerate');
  assert.deepEqual({ ...again, requestId: 'x' }, {
    type: 'job.regenerate', jobId: 'job-1', requestId: 'x', prompt: 'slower', bpmOverride: 90,
  });
  await p.server({ type: 'job.accepted', requestId: again.requestId, jobId: 'job-1', revision: 2, status: 'generating' });
  await p.server(result('job-1', 2));
  assert.equal(p.state.job.result?.revision, 2);
});

test('"replace file" leaves the song of another tab alone; "no song is left here" does not', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await settle();
  const kept = device.data.get('current') as { savedAt: number };
  const theirs = { ...kept, name: 'two.mp3', savedAt: kept.savedAt + 1 };
  device.data.set('current', theirs);
  p.page.replace();
  await settle();
  assert.equal(device.data.get('current'), theirs);
  await p.page.forgetEverySong();
  assert.equal(device.data.size, 0);
  assert.equal(p.page.getState().track.file, null);
});

// ---------------------------------------------------------------- reloads and other tabs

test('a reload brings back the song, its upload and its job, as often as the page is reloaded', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await before.uploads[0].done('up-1');
  void before.page.convert(REQUEST);
  await accept(before, 'job-1');
  before.page.close();
  await new Promise((r) => setTimeout(r, 5));
  (await openPage()).page.close();

  const p = await openPage();
  assert.deepEqual(p.ofType('job.subscribe').map((m) => m.jobId), ['job-1']);
  const { file, uploadId, durationSec, restored } = p.state.track;
  assert.deepEqual([file?.name, uploadId, durationSec, restored], ['one.mp3', 'up-1', 180, true]);
  assert.equal(p.uploads.length, 0, 'it is still up there');
  await p.server(result('job-1'));
  assert.equal(p.state.job.result?.code, 'code of job-1');
});

test('which part of the song a job is about is known, also after a reload and next to a newer job', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await before.uploads[0].done('up-1');
  await before.page.convert(REQUEST);
  await accept(before, 'job-1');
  await before.server(result('job-1'));
  assert.deepEqual(before.page.partOf('job-1'), { start: 12.5, end: 22.5 });
  await before.page.convert({ ...REQUEST, selection: { start: 40, end: 48 } });
  await accept(before, 'job-2');
  assert.deepEqual(before.page.partOf('job-1'), { start: 12.5, end: 22.5 }, 'its result is still on the screen');
  assert.deepEqual(before.page.partOf('job-2'), { start: 40, end: 48 });
  before.page.close();

  const after = await openPage();
  assert.deepEqual(after.page.partOf('job-2'), { start: 40, end: 48 });
  assert.equal(after.page.partOf('job-1'), null);
  // "write it again" is accepted under the same name, and nobody has marked anything new
  await after.server(result('job-2'));
  after.page.regenerate({});
  await after.server({
    type: 'job.accepted', requestId: after.ofType('job.regenerate')[0].requestId, jobId: 'job-2', revision: 2, status: 'generating',
  });
  after.page.close();
  assert.deepEqual((await openPage()).page.partOf('job-2'), { start: 40, end: 48 });
});

test('a reload in the middle of the upload sends the song again', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await settle();
  before.page.close();

  const p = await openPage();
  assert.equal(p.uploads[0].file.name, 'one.mp3');
  await p.uploads[0].done('up-9');
  assert.equal(p.state.track.uploadId, 'up-9');
});

test('a reconnect asks for the job on the screen; with only a result there is nothing to ask for', async () => {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  const reconnect = () => {
    p.sockets.at(-1)!.drop();
    return nextConnection(p);
  };
  await reconnect();
  assert.deepEqual(p.ofType('job.subscribe').map((m) => m.jobId), ['job-1']);

  await p.server(result('job-1'));
  void p.page.convert(REQUEST); // on its way when the connection breaks off again
  await reconnect();
  assert.equal(p.ofType('job.subscribe').length, 1);
  assert.equal(p.state.job.error?.code, 'request_lost');
  assert.equal(p.state.job.result?.code, 'code of job-1', 'and the result stays');
});

test('a song another tab has picked since is not taken for this one after a reload', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await before.uploads[0].done('up-1');
  before.page.close();
  // The other tab: same device, its own sessionStorage.
  const kept = device.data.get('current') as { savedAt: number };
  device.data.set('current', { ...kept, blob: song('two.mp3'), name: 'two.mp3', savedAt: kept.savedAt - 1 });

  const p = await openPage();
  assert.equal(p.state.track.file, null);
  assert.equal(p.uploads.length, 0);
});

test('a song picked before the kept one was read stays, also in a browser that keeps no notes', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await before.uploads[0].done('up-1');
  before.page.close();
  noSession();

  const sockets: FakeSocket[] = [];
  const page = new Conversion({
    url: 'ws://test/ws',
    openSocket: (url) => { sockets.push(new FakeSocket(url)); return sockets.at(-1) as unknown as WebSocket; },
    upload: () => new Promise(() => {}),
  });
  pages.push(page);
  page.open();
  page.pick(song('two.mp3')); // at once
  await settle();
  assert.deepEqual([page.getState().track.file?.name, page.getState().track.restored], ['two.mp3', false]);
});

test('after the hour, neither the song nor the job comes back', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await before.uploads[0].done('up-1');
  before.page.close();
  const kept = device.data.get('current') as { savedAt: number };
  device.data.set('current', { ...kept, savedAt: Date.now() - KEEP_TTL_MS });

  const p = await openPage();
  assert.equal(p.state.track.file, null);
  assert.equal(device.data.size, 0, 'and it has left the device');
});

/** The server had the answer already: everything comes at once. */
const ready = async (p: Page, jobId: string) => {
  await p.server({
    type: 'job.accepted', requestId: p.ofType('job.create').at(-1)!.requestId, jobId, revision: 1, status: 'done',
  });
  await p.server({ type: 'job.status', jobId, revision: 1, status: 'done' });
  await p.server({ ...result(jobId), madeAt: 1 });
};

test('an example is not sent: the server has it, and the page names it, also after a reload', async () => {
  let p = await openPage();
  p.page.pick(song('Für Elise.mp3'), 'example:fur-elise');
  await settle();
  assert.equal(p.uploads.length, 0);
  assert.equal(p.state.track.progress, null, 'nothing goes up, so there is nothing to show');
  p.page.close();

  p = await openPage();
  assert.equal(p.state.track.file?.name, 'Für Elise.mp3');
  assert.equal(p.state.track.uploadId, 'example:fur-elise');
  assert.equal(p.uploads.length, 0);
  assert.equal(await p.page.convert(REQUEST), null);
  assert.deepEqual(p.cuts, []);
  assert.equal(p.ofType('job.create')[0].uploadId, 'example:fur-elise');
  await ready(p, 'job-1');
  assert.equal(p.state.job.status, 'done');
  assert.equal(p.state.job.result?.madeAt, 1);
  assert.equal(p.uploads.length, 0);
  p.page.close();

  p = await openPage();
  assert.deepEqual(p.ofType('job.subscribe').map((m) => m.jobId), ['job-1'], 'and its code comes back like any other');
});

test('a server that does not know the example gets it like any other song, once', async () => {
  const p = await openPage();
  p.page.pick(song('Für Elise.mp3'), 'example:fur-elise');
  void p.page.convert(REQUEST);
  await settle();
  await p.server({
    type: 'job.error', requestId: p.ofType('job.create')[0].requestId, code: 'upload_not_found', message: 'expired',
  });
  assert.equal(p.state.repairing, true);
  assert.equal(p.uploads.length, 1);
  await p.uploads[0].done('up-1');
  const again = p.ofType('job.create').at(-1)!;
  assert.equal(again.uploadId, 'up-1');
  assert.deepEqual(again.snippet, { selStartSec: 12.5, selEndSec: 22.5 });
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  assert.equal(p.state.job.result?.code, 'code of job-1');
  assert.equal(p.state.job.error, null);
});

test('an example in the middle of an upload: the other song stops going up, and its late answer is dropped', async () => {
  const p = await openPage();
  p.page.pick(song('mine.mp3'));
  p.uploads[0].progress(0.4);
  p.page.pick(song('Für Elise.mp3'), 'example:fur-elise');
  assert.equal(p.uploads[0].aborted(), true);
  assert.equal(p.state.track.progress, null);
  await p.uploads[0].done('up-1');
  assert.equal(p.state.track.uploadId, 'example:fur-elise');
  p.page.pick(song('mine.mp3'));
  await settle();
  assert.equal(p.uploads.length, 2, 'a song of the visitor goes up again as before');
});

test('a page that is put up twice still has one connection and sends its song once', async () => {
  const before = await openPage();
  before.page.pick(song('one.mp3'));
  await settle();
  before.page.close();

  const p = await openPage({ twice: true });
  assert.equal(p.sockets.filter((s) => s.readyState !== 3).length, 1);
  assert.equal(p.state.job.connection, 'open');
  assert.equal(p.state.track.file?.name, 'one.mp3');
  assert.equal(p.uploads.length, 1);
});

test('whoever listens hears every change, until they leave', async () => {
  const p = await openPage();
  let calls = 0;
  const leave = p.page.subscribe(() => { calls += 1; });
  const before = p.state;
  p.page.pick(song('one.mp3'));
  assert.ok(calls > 0);
  assert.notEqual(p.state, before, 'a change is a new object');
  assert.equal(p.state, p.page.getState(), 'and without one it is the same');
  leave();
  const heard = calls;
  p.page.replace();
  assert.equal(calls, heard);
});

// ---------------------------------------------------------------- the code on the sheet

/** The page with the code of a song, and the server's hand on the job. */
async function withCode() {
  const p = await openPage();
  p.page.pick(song('one.mp3'));
  await p.uploads[0].done('up-1');
  void p.page.convert(REQUEST);
  await accept(p, 'job-1');
  await p.server(result('job-1'));
  return p;
}
/** What lies on the sheet, and what Undo and Redo would do. */
const sheet = (p: Page) => {
  const { history } = p.state.sheet!;
  return [codeOf(history), undoes(history), redoes(history)];
};
/** The page goes away and comes back. The server says nothing yet. */
const reload = (p: Page) => {
  p.page.close();
  return openPage();
};
const status = (state: string, revision: number) => ({ type: 'job.status', jobId: 'job-1', revision, status: state });
/** The server takes the newest wish. */
const takeWish = (p: Page, revision = 2) => p.server({
  type: 'job.accepted', requestId: p.ofType('job.regenerate').at(-1)!.requestId, jobId: 'job-1', revision, status: 'generating',
});
const changed = (code: string, wish: string, revision = 2) => ({ ...result('job-1', revision), code, change: { wish } });
const failed = (code: string, more: object = {}) => ({ type: 'job.error', jobId: 'job-1', code, message: 'for developers', ...more });

test('what was typed survives a reload, and Undo leads to what the server had sent', async () => {
  let p = await withCode();
  assert.deepEqual(sheet(p), ['code of job-1', null, null]);
  p.page.type('code of job-1, louder');
  p.page.type('code of job-1, louder!');
  p = await reload(p);
  assert.equal(p.state.sheet, null, 'not before the server has the job as well');
  await p.server(status('done', 1));
  await p.server(result('job-1'));
  assert.deepEqual(sheet(p), ['code of job-1, louder!', TYPED, null]);
  p.page.undo();
  assert.deepEqual(sheet(p), ['code of job-1', null, TYPED]);
  p = await reload(p);
  await p.server(result('job-1'));
  assert.deepEqual(sheet(p), ['code of job-1', null, TYPED], 'and where one was between Undo and Redo');
  p.page.redo();
  assert.deepEqual(sheet(p), ['code of job-1, louder!', TYPED, null]);
});

test('no moment shows a new result next to the code of the one before', async () => {
  const p = await withCode();
  p.page.type('typed');
  p.page.change('darker');
  await takeWish(p);
  await p.server(changed('typed, darker', 'darker'));
  for (const { job, sheet: laid } of p.seen) assert.equal(job.result?.revision, laid?.revision);
});

test('a wish is about the code as it stands there, and the answer is a version of its own', async () => {
  const p = await withCode();
  p.page.type('typed by hand');
  p.page.change('darker bass', { from: 0, to: 5 });
  const [message] = p.ofType('job.regenerate');
  assert.deepEqual({ ...message, requestId: 'x' }, {
    type: 'job.regenerate', jobId: 'job-1', requestId: 'x',
    prompt: 'darker bass', code: 'typed by hand', marked: { from: 0, to: 5 },
  });
  p.page.change('darker bass');
  assert.equal(p.ofType('job.regenerate').length, 1, 'a second tap sends nothing');
  assert.equal(p.state.sheet?.wish, 'darker bass');
  await takeWish(p);
  await p.server(changed('typed by hand, darker', 'darker bass'));
  assert.deepEqual(sheet(p), ['typed by hand, darker', 'darker bass', null]);
  assert.equal(p.state.sheet?.wish, null);
  p.page.undo();
  assert.deepEqual(sheet(p), ['typed by hand', TYPED, 'darker bass']);
  // The next wish starts from what lies on the sheet now.
  p.page.change('softer');
  assert.equal(p.ofType('job.regenerate')[1].code, 'typed by hand');
});

test('written again from the notes: one more version, and what was typed is one step away', async () => {
  const p = await withCode();
  p.page.type('typed by hand');
  p.page.regenerate({ bpmOverride: 90 });
  await takeWish(p);
  await p.server({ ...result('job-1', 2), code: 'at 90' });
  assert.deepEqual(sheet(p), ['at 90', 'written again', null]);
  p.page.undo();
  assert.deepEqual(sheet(p), ['typed by hand', TYPED, 'written again']);
});

test('a code put there by the visitor has a name and a way back', async () => {
  const p = await withCode();
  p.page.type('typed');
  p.page.put('the code before the AI', 'raw');
  assert.deepEqual(sheet(p), ['raw', 'the code before the AI', null]);
  p.page.undo();
  assert.deepEqual(sheet(p), ['typed', TYPED, 'the code before the AI']);
});

test('after a reconnect the server says its result once more: the sheet stays as it is', async () => {
  const p = await withCode();
  p.page.type('typed');
  await p.server(status('done', 1));
  await p.server(result('job-1'));
  assert.deepEqual(sheet(p), ['typed', TYPED, null]);
});

for (const [when, answers] of [
  ['while the page was away', [status('done', 2), changed('two', 'darker')]],
  ['after it was back', [result('job-1'), status('generating', 2), status('done', 2), changed('two', 'darker')]],
] as const) {
  test(`a reload in the middle of a change: the answer that comes ${when} is one more version`, async () => {
    let p = await withCode();
    p.page.type('typed');
    p.page.change('darker');
    await takeWish(p);
    p = await reload(p);
    for (const [i, answer] of answers.entries()) {
      await p.server(answer);
      if (answers.length === 4 && i === 1) {
        assert.deepEqual(sheet(p), ['typed', TYPED, null], 'the code can be read in the meantime');
        assert.equal(p.state.sheet?.wish, 'darker', 'and the page knows what is being done');
      }
    }
    assert.deepEqual(sheet(p), ['two', 'darker', null]);
    assert.deepEqual([p.state.sheet?.wish, p.state.job.error], [null, null]);
    p.page.undo();
    assert.deepEqual(sheet(p), ['typed', TYPED, 'darker']);
  });
}

test('a change that fails leaves the code as it was; the page knows the wish, also after a reload', async () => {
  let p = await withCode();
  p.page.type('typed');
  p.page.change('darker');
  await takeWish(p);
  await p.server(failed('change_failed', { revision: 2 }));
  assert.deepEqual(sheet(p), ['typed', TYPED, null]);
  assert.deepEqual([p.state.job.error?.code, p.state.sheet?.wish], ['change_failed', 'darker']);
  p = await reload(p);
  await p.server(result('job-1')); // the last good one, then what became of the change
  await p.server(failed('change_failed', { revision: 2 }));
  assert.deepEqual([sheet(p)[0], p.state.job.error?.code, p.state.sheet?.wish], ['typed', 'change_failed', 'darker']);
  p.page.type('typed once more');
  assert.equal(p.state.sheet?.wish, null, 'gone on without it: then it is over');
});

test('a wish the server refuses leaves no trace', async () => {
  const p = await withCode();
  p.page.change('darker');
  await p.server(failed('rate_limited', { requestId: p.ofType('job.regenerate')[0].requestId }));
  assert.deepEqual([p.state.job.error?.code, p.state.sheet?.wish, p.state.job.pendingRequestId], ['rate_limited', null, null]);
  assert.deepEqual(sheet(p), ['code of job-1', null, null]);
  p.sockets.at(-1)!.drop();
  await nextConnection(p);
  await p.server(status('done', 1));
  await p.server(result('job-1'));
  assert.equal(p.state.job.error, null, 'it was not lost, it was refused');
});

test('without a connection a wish is not sent, and the page says so', async () => {
  const p = await withCode();
  p.sockets.at(-1)!.drop();
  p.page.change('darker');
  assert.deepEqual([p.state.job.error?.code, p.state.sheet?.wish], ['disconnected', null]);
  assert.deepEqual(p.ofType('job.regenerate'), []);
});

test('the connection breaks off with the wish: the server is asked whether it has heard it', async () => {
  const p = await withCode();
  p.page.change('darker');
  p.sockets.at(-1)!.drop();
  assert.equal(p.state.job.error, null, 'nobody knows yet');
  await nextConnection(p);
  // It has not: it says "done" as if nothing had been asked.
  await p.server(status('done', 1));
  await p.server(result('job-1'));
  assert.deepEqual([p.state.job.error?.code, p.state.sheet?.wish], ['wish_lost', 'darker']);

  p.page.change('darker');
  p.sockets.at(-1)!.drop();
  await nextConnection(p);
  // This time it has: it sends the last good code and goes on.
  await p.server(result('job-1'));
  assert.equal(p.state.job.error, null);
  await p.server(status('generating', 2));
  assert.deepEqual([p.state.job.status, p.state.job.error], ['generating', null]);
  await p.server(changed('two', 'darker'));
  assert.deepEqual(sheet(p), ['two', 'darker', null]);
});

test('"stop" before the server has taken the wish: it is cancelled as soon as it is', async () => {
  const p = await withCode();
  p.page.change('darker');
  p.page.cancel();
  assert.deepEqual([p.state.job.status, p.state.job.pendingRequestId], ['done', null]);
  await takeWish(p);
  assert.deepEqual(p.ofType('job.cancel').map((m) => m.jobId), ['job-1']);
  assert.equal(p.state.job.status, 'done', 'and the page does not go to work again');
  await p.server(failed('cancelled', { revision: 2 }));
  assert.deepEqual(sheet(p), ['code of job-1', null, null]);
  // The next one is taken as usual.
  p.page.change('softer');
  await takeWish(p, 3);
  assert.equal(p.ofType('job.cancel').length, 1);
  assert.equal(p.state.job.status, 'generating');
});

test('another part of the song: its code takes the place of the old one when it is there, and not before', async () => {
  const p = await withCode();
  p.page.type('typed');
  void p.page.convert(REQUEST);
  await accept(p, 'job-2');
  assert.deepEqual(sheet(p), ['typed', TYPED, null]);
  await p.server({ type: 'job.error', jobId: 'job-2', revision: 1, code: 'nothing_heard', message: 'silence' });
  assert.deepEqual(sheet(p), ['typed', TYPED, null], 'it came to nothing: the old one is still there');
  void p.page.convert(REQUEST);
  await accept(p, 'job-3');
  await p.server(result('job-3'));
  assert.deepEqual(sheet(p), ['code of job-3', null, null]);
  assert.doesNotMatch(tab.map.get('restrudel.sheet')!, /"typed":"/, 'also on the device');
});

for (const [how, leave] of [
  ['another song', (p: Page) => p.page.pick(song('two.mp3'))],
  ['"replace file"', (p: Page) => p.page.replace()],
  ['"delete my song"', (p: Page) => p.page.forgetEverySong()],
] as const) {
  test(`${how} takes the code off the page and the device`, async () => {
    const p = await withCode();
    p.page.type('typed');
    assert.match(tab.map.get('restrudel.sheet')!, /typed/);
    void leave(p);
    await settle();
    assert.equal(p.state.sheet, null);
    assert.equal(tab.map.has('restrudel.sheet'), false);
    p.page.type('still typing');
    assert.equal(tab.map.has('restrudel.sheet'), false, 'nothing puts it back');
  });
}

test('the code stays for the hour of its song, and not longer', async (t) => {
  let p = await withCode();
  p.page.type('typed');
  const kept = JSON.parse(tab.map.get('restrudel.sheet')!);
  const { savedAt } = device.data.get('current') as { savedAt: number };
  assert.equal(kept.savedAt, savedAt, 'by the clock of the song');
  tab.map.set('restrudel.sheet', JSON.stringify({ ...kept, savedAt: Date.now() - KEEP_TTL_MS }));
  p = await reload(p);
  await p.server(result('job-1'));
  assert.deepEqual(sheet(p), ['code of job-1', null, null], 'after the hour the typed code is not found again');

  // The page is still open when the hour is up: nothing is written after that.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + KEEP_TTL_MS });
  tab.map.delete('restrudel.sheet');
  p.page.type('typed after the hour');
  assert.equal(tab.map.has('restrudel.sheet'), false);
  assert.equal(sheet(p)[0], 'typed after the hour', 'but it is on the page');
});

test('a device without room keeps at least what lies on the sheet', async () => {
  let p = await withCode();
  const { setItem } = tab.store;
  tab.store.setItem = (key, value) => {
    if (value.length > 500) throw new Error('full');
    setItem(key, value);
  };
  for (const [i, wish] of ['darker', 'softer', 'faster'].entries()) {
    p.page.change(wish);
    await takeWish(p, i + 2);
    await p.server(changed(`${wish} ${'x'.repeat(100)}`, wish, i + 2));
  }
  p.page.type('typed');
  assert.equal(p.state.sheet?.history.versions.length, 4, 'the page itself has them all');
  p = await reload(p);
  await p.server(result('job-1', 4));
  assert.deepEqual(sheet(p), ['typed', TYPED, null]);
});

test('a browser that keeps nothing: the way back works until the reload', async () => {
  noSession();
  const p = await withCode();
  p.page.type('typed');
  p.page.undo();
  assert.deepEqual(sheet(p), ['code of job-1', null, TYPED]);
});
