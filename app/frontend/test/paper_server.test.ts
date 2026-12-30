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
async function openPage(health?: () => Promise<{ budget?: string }>) {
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
  const page = new Server(conversion, health);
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
async function converting(health?: () => Promise<{ budget?: string }>) {
  const p = await openPage(health);
  p.page.pick(new File(['la'], 'song.mp3'));
  await p.uploads[0].done('up-1');
  p.page.convert(PART, SOUND);
  await p.accept('job-1');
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
  assert.deepEqual([piece.id, piece.part, piece.written], ['job-1/72', PART, null]);
  assert.equal(p.page.getState().code, elise.code);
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
  const { piece } = p.page.getState();
  p.page.type('note("c e g")');
  await p.result('job-1');
  assert.equal(p.page.getState().piece, piece);
  assert.equal(p.page.getState().code, 'note("c e g")');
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

test('no money for a new song: until when, and the way to the pieces that cost nothing', async () => {
  const p = await converting();
  await p.result('job-1');
  const USED_UP = 'This free demo has used its money for today.';
  p.page.convert(PART, SOUND);
  await p.say({
    type: 'job.error', requestId: p.sent('job.create').at(-1).requestId, code: 'budget_used', retryAfterSec: 18_000,
    message: `${USED_UP} New conversions work again in about 5 hours.`,
  });
  const { problem, working, code } = p.page.getState();
  assert.deepEqual(problem, {
    text: `${USED_UP} New conversions work again in about 5 hours. All pieces of the library still open.`, library: true,
  });
  assert.deepEqual([working, code], [false, elise.code], 'and the song from before is still there');

  // The code on the sheet needs no library.
  for (const ask of [() => p.page.change('darker'), () => p.page.rewrite({ bpm: 90 })]) {
    ask();
    assert.equal(p.page.getState().problem, null);
    await p.say({
      type: 'job.error', requestId: p.sent('job.regenerate').at(-1).requestId, jobId: 'job-1', code: 'budget_used',
      message: `${USED_UP} The AI can change your code again in about 5 hours.`,
    });
    assert.deepEqual(p.page.getState().problem, {
      text: `${USED_UP} The AI can change your code again in about 5 hours. You can still type into it yourself.`, library: false,
    });
    assert.deepEqual([p.page.getState().changing, p.page.getState().code], [false, elise.code]);
  }

  p.page.convert(PART, SOUND);
  await p.accept('job-2');
  await p.fail('job-2', 'gpu_failed');
  assert.equal(p.page.getState().problem!.library, false, 'any other problem is one of this part');
});

test('no money: told before anybody has gone to any trouble for a song', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let budget = async (): Promise<{ budget?: string }> => ({ budget: 'ok' });
  const p = await converting(() => budget());
  await p.result('job-1');
  assert.equal(await p.page.refuses(), null);
  for (const [limit, words] of [['day', 'for today'], ['month', 'for this month']]) {
    budget = async () => ({ budget: limit });
    assert.deepEqual(await p.page.refuses(), {
      text: `This free demo has no money left ${words}, so nothing new can be converted right now. `
        + 'All pieces of the library still open.',
      library: true,
    });
  }
  for (const other of [async () => ({ budget: 'off' }), async () => ({}), () => Promise.reject(new Error('no line'))]) {
    budget = other;
    assert.equal(await p.page.refuses(), null, 'what nobody knows keeps nobody from trying');
  }

  // The share of one visitor the server names only when it refuses something.
  budget = async () => ({ budget: 'ok' });
  const refused = async () => {
    p.page.convert(PART, SOUND);
    await p.say({
      type: 'job.error', requestId: p.sent('job.create').at(-1).requestId, code: 'budget_used', retryAfterSec: 18_000,
      message: 'You have used your share of this free demo for today. New conversions work again in about 5 hours.',
    });
    return p.page.getState().problem;
  };
  const problem = await refused();
  assert.match(problem!.text, /^You have used your share/);
  assert.deepEqual(await p.page.refuses(), problem);
  t.mock.timers.tick(59 * 60_000);
  assert.deepEqual(await p.page.refuses(), problem);
  t.mock.timers.tick(60_000);
  assert.equal(await p.page.refuses(), null, 'after an hour "5 hours" is wrong');

  await refused();
  p.page.convert(PART, SOUND);
  await p.accept('job-2');
  await p.result('job-2');
  assert.equal(await p.page.refuses(), null, 'and it is over when something was converted');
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

// ---------------------------------------------------------------- the code on the sheet

/** The page with its code, and what the server says to a change of it. */
async function withCode({ words = true } = {}) {
  const p = await converting();
  await p.say({ type: 'hello', version: '1', transcriber: 'mock', limits: { maxWavBytes: 1000, minSnippetSec: 3, maxSnippetSec: 10, maxPromptChars: 2000, ...(words && { maxCodeChars: 20_000 }) } });
  await p.result('job-1');
  return {
    ...p,
    get state() { return p.page.getState(); },
    /** The server takes the newest wish, or the newest "once more". */
    take: (revision = 2) => p.say({
      type: 'job.accepted', requestId: p.sent('job.regenerate').at(-1).requestId, jobId: 'job-1', revision, status: 'generating',
    }),
    answer: (more: object, revision = 2) => p.say({
      type: 'job.result', jobId: 'job-1', revision, codegen: 'm2s', timings: {}, ...elise, ...more,
    }),
  };
}

test('while the code is changed it stays on the sheet: the page is not back at the folding', async () => {
  const p = await withCode();
  const { piece } = p.state;
  assert.deepEqual([p.state.words, p.state.changing, p.state.wish], [true, false, null]);
  p.page.change('darker bass', { from: 3, to: 9 });
  const [message] = p.sent('job.regenerate');
  assert.deepEqual([message.prompt, message.code, message.marked], ['darker bass', elise.code, { from: 3, to: 9 }]);
  for (const step of [() => p.take(), () => p.say({ type: 'job.status', jobId: 'job-1', revision: 2, status: 'done' })]) {
    const { changing, working, said, code, wish } = p.state;
    assert.deepEqual([changing, working, said, code, wish], [true, false, 'Changing the code', elise.code, 'darker bass']);
    await step();
  }
  assert.equal(p.state.changing, true, 'the server says "done" before it sends the code');
  await p.answer({ code: 'darker', change: { wish: 'darker bass', notes: 'The notes are the same.' } });
  assert.equal(p.state.details?.notes, 'The notes are the same.');
  const { changing, code, undo, redo, wish, problem } = p.state;
  assert.deepEqual([changing, code, undo, redo, wish, problem], [false, 'darker', 'darker bass', null, null, null]);
  assert.equal(p.state.piece, piece, 'the notes are the same, so the picture stays');
  p.page.undo();
  assert.deepEqual([p.state.code, p.state.undo, p.state.redo], [elise.code, null, 'darker bass']);
  p.page.redo();
  assert.equal(p.state.code, 'darker');
});

test('a change that fails is told with the comfort that the code is as it was', async () => {
  const p = await withCode();
  p.page.type('typed');
  for (const [i, [code, words]] of ([
    ['change_failed', /did not work out, so your code is as it was/],
    ['llm_failed', /could not be reached, so your code is as it was/],
    ['interrupted', /broke off in the middle, so your code is as it was/],
  ] as const).entries()) {
    p.page.change('darker');
    await p.take(2 + i);
    await p.say({ type: 'job.error', jobId: 'job-1', revision: 2 + i, code, message: 'for developers' });
    assert.match(p.state.problem!.text, words);
    assert.deepEqual([p.state.code, p.state.changing, p.state.wish], ['typed', false, 'darker']);
  }
  // Another part of the song has nothing to do with the code on the sheet.
  p.page.convert({ start: 30, end: 36 }, SOUND);
  assert.deepEqual([p.state.working, p.state.changing], [true, false]);
  await p.accept('job-2');
  await p.fail('job-2', 'llm_failed');
  assert.doesNotMatch(p.state.problem!.text, /your code/);
});

test('"stop" ends a change, and that is no problem', async () => {
  const p = await withCode();
  p.page.change('darker');
  await p.take();
  p.page.stop();
  await p.say({ type: 'job.error', jobId: 'job-1', revision: 2, code: 'cancelled', message: 'stopped' });
  assert.deepEqual([p.state.changing, p.state.problem, p.state.code], [false, null, elise.code]);
});

test('written once more from the notes: in another way it is the same piece, on another beat a new one', async () => {
  const p = await withCode();
  const { piece } = p.state;
  p.page.rewrite({ way: 'llm' });
  assert.deepEqual([p.state.said, p.state.wish], ['Writing the code once more', null]);
  const [message] = p.sent('job.regenerate');
  assert.deepEqual([message.codegen, message.bpmOverride, message.code], ['llm', undefined, undefined]);
  p.page.rewrite({ way: 'm2s' });
  assert.equal(p.sent('job.regenerate').length, 1, 'one at a time');
  await p.take();
  await p.answer({ code: 'by the AI' });
  assert.deepEqual([p.state.code, p.state.undo], ['by the AI', 'written again']);
  assert.equal(p.state.piece, piece);

  p.page.rewrite({ bpm: 144 });
  assert.equal(p.sent('job.regenerate')[1].bpmOverride, 144);
  await p.take(3);
  await p.answer({ code: 'at 144', tempoBpm: 144 }, 3);
  assert.notEqual(p.state.piece, piece);
  assert.equal(p.state.piece?.drawn.bpm, 144);
  assert.deepEqual(p.state.piece?.part, PART, 'it is still the same part of the song');

  // The version from before began with the part, this one a quarter of a second later: as it is after a deploy.
  assert.equal(p.state.piece?.start, 0);
  let later = p.state.piece;
  for (const revision of [4, 5]) {
    p.page.rewrite({ way: 'm2s' });
    await p.take(revision);
    await p.answer({ code: `version ${revision}`, tempoBpm: 144, offsetSec: 0.25 }, revision);
    if (revision === 4) later = p.state.piece;
  }
  assert.equal(later?.start, 0.25);
  assert.equal(p.state.piece, later, 'and now it stays the same piece');
});

test('what one may choose before the first version goes to the server, and nothing has to be chosen', async () => {
  const p = await openPage();
  p.page.pick(new File(['la'], 'song.mp3'));
  await p.uploads[0].done('up-1');
  p.page.convert(PART, SOUND, { wish: 'only the melody', way: 'llm', model: 'base', level: -12 });
  const chosen = p.sent('job.create')[0];
  assert.deepEqual([chosen.prompt, chosen.codegen, chosen.model, chosen.peakDb], ['only the melody', 'llm', 'base', -12]);
  await p.accept('job-1');
  await p.result('job-1');
  p.page.convert(PART, SOUND);
  const plain = p.sent('job.create')[1];
  assert.deepEqual([plain.prompt, plain.codegen, plain.model, plain.peakDb], [undefined, 'm2s+polish', 'auto', -1]);
});

test('a server that cannot change code in words yet: the page knows it', async () => {
  const p = await withCode({ words: false });
  assert.equal(p.state.words, false);
});

const notesOf = ({ events, tempoBpm, offsetSec, stepsPerBar }: typeof elise) => ({ events, tempoBpm, offsetSec, stepsPerBar });

test('the notes come before the code, and nothing changes in the drawing when it comes', async () => {
  const p = await converting();
  assert.equal(p.page.getState().notes, null);
  await p.say({ type: 'job.notes', jobId: 'job-1', revision: 1, ...notesOf(elise) });
  await p.status('job-1', 'generating');
  assert.deepEqual(p.now, [2, null, true]);
  const { notes, piece, code } = p.page.getState();
  assert.deepEqual([piece, code], [null, null], 'there is no code yet');
  assert.deepEqual([notes!.id, notes!.part, notes!.drawn.notes.length], ['job-1/72', PART, elise.events.length]);
  await p.result('job-1');
  assert.equal(p.page.getState().piece, notes, 'the very same piece');
  assert.equal(p.page.getState().notes, null);
});

test('a server from before says nothing about notes, and all is as it was', async () => {
  const p = await converting();
  await p.status('job-1', 'generating');
  await p.result('job-1');
  assert.ok(p.told.every(({ notes }) => notes === null));
  assert.equal(p.page.getState().code, elise.code);
});

test('when the code fails the notes stay, and it is written from them once more', async () => {
  const p = await converting();
  await p.result('job-1');
  p.page.convert({ start: 30, end: 38 }, SOUND);
  await p.accept('job-2');
  await p.say({ type: 'job.notes', jobId: 'job-2', revision: 1, ...notesOf(elise) });
  await p.fail('job-2', 'codegen_failed');
  const { notes, problem, working, piece } = p.page.getState();
  assert.deepEqual([notes!.job, working, piece!.job], ['job-2', false, 'job-1']);
  assert.match(problem!.text, /No code that plays/);

  p.page.finish();
  assert.equal(p.sent('job.regenerate').at(-1).jobId, 'job-2', 'and not the code that lies on the sheet');
  const { requestId } = p.sent('job.regenerate').at(-1);
  await p.say({ type: 'job.accepted', requestId, jobId: 'job-2', revision: 2, status: 'generating' });
  assert.deepEqual([p.now, p.page.getState().problem, p.page.getState().notes], [[2, null, true], null, notes]);
  await p.say({ type: 'job.result', jobId: 'job-2', revision: 2, codegen: 'm2s', timings: {}, ...elise });
  assert.equal(p.page.getState().piece, notes);
});

test('written again from the sheet, it is the code on the sheet, also when a newer part has failed', async () => {
  const p = await converting();
  await p.result('job-1');
  p.page.convert({ start: 30, end: 38 }, SOUND);
  await p.accept('job-2');
  await p.say({ type: 'job.notes', jobId: 'job-2', revision: 1, ...notesOf(elise) });
  await p.fail('job-2', 'codegen_failed');
  p.page.rewrite({ bpm: 90 });
  assert.equal(p.sent('job.regenerate').at(-1).jobId, 'job-1');
});

test('who waits reads how many are before them', async () => {
  const p = await converting();
  await p.say({ type: 'job.status', jobId: 'job-1', revision: 1, status: 'queued', before: 2 });
  assert.deepEqual(p.now, [null, 'Waiting for a free place: 2 songs before yours', true]);
  await p.say({ type: 'job.status', jobId: 'job-1', revision: 1, status: 'queued', before: 0 });
  assert.deepEqual(p.now, [null, 'Waiting for a free place: yours is next', true]);
});
