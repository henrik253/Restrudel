// jobstate.test.ts — the guards that keep one song's answers out of another
// song's screen. Pure reducer, so Node runs it with no browser and no React
// (node --test strips the types).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialJobState, isOurs, isWorking, jobReducer, keepEffect, placeInLine, WORKING } from '../src/lib/jobstate.ts';

const on = (state, msg) => jobReducer(state, { kind: 'server', msg });
const accepted = (jobId, requestId, status = 'queued', revision = 1) =>
  ({ type: 'job.accepted', jobId, requestId, revision, status });
const status = (jobId, s, revision = 1) => ({ type: 'job.status', jobId, revision, status: s });
const result = (jobId, code, revision = 1) =>
  ({ type: 'job.result', jobId, revision, code, codegen: 'llm', tempoBpm: 120, events: [], timings: {} });
const pending = (state, requestId, jobId = undefined) => jobReducer(state, { kind: 'pending', requestId, jobId });
const closed = (state) => jobReducer(state, { kind: 'connection', state: 'closed' });
/** A song that has been converted: its result is on the screen. */
const finished = (jobId = 'job-1', code = 'SONG ONE') =>
  on(on(pending(initialJobState, 'r1'), accepted(jobId, 'r1')), result(jobId, code));

test('a job is remembered when the server accepts the request we are waiting for', () => {
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  assert.equal(s.pendingRequestId, 'r1');
  assert.equal(s.jobId, null);
  s = on(s, accepted('job-1', 'r1'));
  assert.equal(s.jobId, 'job-1');
  assert.equal(s.pendingRequestId, null);
  assert.equal(s.status, 'queued');
});

test('a job.accepted for another request is ignored', () => {
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r2' });
  s = on(s, accepted('job-old', 'r1'));
  assert.equal(s.jobId, null, 'the late answer of the first song must not become the current job');
  s = on(s, accepted('job-new', 'r2'));
  assert.equal(s.jobId, 'job-new');
});

test('a new song never shows the old song code', () => {
  // song 1 runs and finishes
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  s = on(s, accepted('job-1', 'r1'));
  s = on(s, result('job-1', 'SONG ONE'));
  assert.equal(s.result?.code, 'SONG ONE');

  // song 2 is sent; the old job is no longer ours
  s = jobReducer(s, { kind: 'pending', requestId: 'r2' });
  assert.equal(s.jobId, null);

  // song 1 answers late, twice — neither answer may land
  s = on(s, status('job-1', 'generating'));
  s = on(s, result('job-1', 'SONG ONE AGAIN'));
  assert.equal(s.result?.code, 'SONG ONE', 'the screen still holds what it had, not the late answer');
  assert.equal(s.status, 'done');

  // song 2 arrives and takes over
  s = on(s, accepted('job-2', 'r2'));
  s = on(s, status('job-2', 'transcribing'));
  s = on(s, result('job-2', 'SONG TWO'));
  assert.equal(s.result?.code, 'SONG TWO');
});

test('an answer from an older revision of our own job is dropped', () => {
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  s = on(s, accepted('job-1', 'r1'));
  s = on(s, result('job-1', 'first', 1));
  s = on(s, accepted('job-1', 'r2', 'generating', 2)); // regenerate
  s = on(s, result('job-1', 'second', 2));
  assert.equal(s.result?.code, 'second');
  s = on(s, result('job-1', 'first again', 1));
  assert.equal(s.result?.code, 'second', 'revision 1 cannot overwrite revision 2');
  s = on(s, status('job-1', 'transcribing', 1));
  assert.equal(s.status, 'done');
});

test('after a reload the job is claimed back and its stage shown', () => {
  let s = jobReducer(initialJobState, { kind: 'restore', jobId: 'job-1' });
  assert.equal(s.jobId, 'job-1');
  assert.equal(s.restoring, true);
  assert.equal(isWorking(s), true, 'the blink before the answer must not show the convert button');
  s = on(s, status('job-1', 'transcribing'));
  assert.equal(s.restoring, false);
  assert.equal(s.status, 'transcribing');
});

test('a reload that finds its job already finished gets the result', () => {
  let s = jobReducer(initialJobState, { kind: 'restore', jobId: 'job-1' });
  s = on(s, status('job-1', 'done'));
  s = on(s, result('job-1', 'CODE'));
  assert.equal(s.status, 'done');
  assert.equal(s.result?.code, 'CODE');
});

test('a reload whose job has expired lands on "ready", not on a red banner', () => {
  let s = jobReducer(initialJobState, { kind: 'restore', jobId: 'gone' });
  s = on(s, { type: 'job.error', jobId: 'gone', code: 'job_not_found', message: 'job not found' });
  assert.equal(s.error, null);
  assert.equal(s.status, 'idle');
  assert.equal(s.jobId, null);
  assert.equal(isWorking(s), false);
});

test('a real error is still an error', () => {
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  s = on(s, accepted('job-1', 'r1'));
  s = on(s, { type: 'job.error', jobId: 'job-1', code: 'gpu_failed', message: 'the model failed' });
  assert.equal(s.status, 'error');
  assert.equal(s.error?.code, 'gpu_failed');
});

test('the last word of a job we let go of stays off the screen', () => {
  // "Replace file" cancels the conversion and resets; the server's "cancelled"
  // must not then paint a banner over the fresh start screen.
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  s = on(s, accepted('job-1', 'r1'));
  s = jobReducer(s, { kind: 'reset' });
  s = on(s, { type: 'job.error', jobId: 'job-1', code: 'cancelled', message: 'cancelled' });
  assert.equal(s.error, null);
  assert.equal(s.status, 'idle');
});

test('an error belonging to another request is ignored', () => {
  let s = jobReducer(initialJobState, { kind: 'pending', requestId: 'r2' });
  s = on(s, { type: 'job.error', requestId: 'r1', code: 'rate_limited', message: 'enough' });
  assert.equal(s.error, null);
  s = on(s, { type: 'job.error', requestId: 'r2', code: 'rate_limited', message: 'enough' });
  assert.equal(s.error?.code, 'rate_limited');
});

// What the socket layer writes down for the next reload. The reducer decides
// what the screen shows; keepEffect decides what sessionStorage keeps, and the
// two must never disagree — a note naming a job the screen has let go of is a
// reload that subscribes to the wrong song.
test('only the job the screen accepts is written down for a reload', () => {
  const state = jobReducer(initialJobState, { kind: 'pending', requestId: 'r1' });
  assert.deepEqual(keepEffect(accepted('job-1', 'r1'), state), { kind: 'remember', jobId: 'job-1' });
});

test('a job.accepted of the previous song is not written down', () => {
  // The visitor picked a second song while the first create was on the wire.
  const state = jobReducer(initialJobState, { kind: 'pending', requestId: 'r2' });
  assert.deepEqual(
    keepEffect(accepted('job-old', 'r1'), state),
    { kind: 'none' },
    'the old job id in sessionStorage would make the next reload subscribe to the first song',
  );
  // And the screen agrees: it does not take the old job either.
  assert.equal(on(state, accepted('job-old', 'r1')).jobId, null);
});

test('the note and the screen agree on every job.accepted', () => {
  const cases = [
    { pendingRequestId: 'r1', msg: accepted('job-1', 'r1') },
    { pendingRequestId: 'r2', msg: accepted('job-1', 'r1') },
    { pendingRequestId: null, msg: accepted('job-1', 'r1') },
    { pendingRequestId: 'r1', msg: accepted('job-1', undefined) }, // an answer to job.subscribe
  ];
  for (const { pendingRequestId, msg } of cases) {
    const state = { ...initialJobState, pendingRequestId };
    const remembered = keepEffect(msg, state).kind === 'remember';
    const onScreen = on(state, msg).jobId === msg.jobId;
    assert.equal(remembered, onScreen, `disagreement for pending=${pendingRequestId} request=${msg.requestId}`);
  }
});

test('a job that failed is dropped, a stranger job is left alone', () => {
  const ours = { ...initialJobState, jobId: 'job-1' };
  const err = (jobId) => ({ type: 'job.error', jobId, code: 'gpu_failed', message: 'no' });
  assert.deepEqual(keepEffect(err('job-1'), ours), { kind: 'forget' });
  assert.deepEqual(keepEffect(err(undefined), ours), { kind: 'none' }, 'an error without a job says nothing about ours');
  assert.deepEqual(keepEffect(err('job-9'), ours), { kind: 'none' });
  assert.deepEqual(keepEffect(status('job-1', 'transcribing'), ours), { kind: 'none' });
  assert.deepEqual(keepEffect({ type: 'hello' }, ours), { kind: 'none' });
});

test('every stage the server can be in counts as working', () => {
  for (const stage of ['queued', 'cutting', 'transcribing', 'generating']) {
    assert.equal(WORKING.has(stage), true, `${stage} must count as working`);
    assert.equal(isWorking({ status: stage, restoring: false, pendingRequestId: null }), true);
  }
  for (const stage of ['idle', 'done', 'error']) {
    assert.equal(isWorking({ status: stage, restoring: false, pendingRequestId: null }), false);
  }
});

// --- the moment between the tap and the server's answer ---------------------
// On a phone it lasts a few tenths of a second, and a lot fits into it: a
// second tap, "Replace file", a connection that breaks.
test('a double tap finds no second button', () => {
  const s = pending(initialJobState, 'r1');
  assert.equal(s.status, 'idle', 'the server has not named a stage yet');
  assert.equal(isWorking(s), true, 'but the page is working from the tap on, so the button is gone');
  assert.equal(isWorking(on(s, accepted('job-1', 'r1'))), true, 'and it stays gone when the answer is there');
});

test('"Replace file" before the answer: the job of the old song never shows', () => {
  let s = pending(initialJobState, 'r1');
  s = jobReducer(s, { kind: 'reset' });
  const late = accepted('job-1', 'r1');
  assert.equal(isOurs(late, s), false, 'so the hook cancels it on the server');
  assert.deepEqual(keepEffect(late, s), { kind: 'none' }, 'and a reload does not go back to it');
  assert.equal(on(s, late), s, 'and the start screen stays as it is');
});

test('"Stop" before the answer goes back to where the visitor was', () => {
  // The first song: back to its convert button.
  let s = jobReducer(pending(initialJobState, 'r1'), { kind: 'letGo' });
  assert.equal(s.status, 'idle');
  assert.equal(isWorking(s), false);
  assert.equal(isOurs(accepted('job-1', 'r1'), s), false);

  // Another selection of a converted song: back to the result it has.
  s = jobReducer(pending(finished('job-1'), 'r2'), { kind: 'letGo' });
  assert.equal(s.status, 'done');
  assert.equal(s.jobId, 'job-1', '"Regenerate" still knows its job');
  assert.equal(s.result?.code, 'SONG ONE');
  assert.equal(isOurs(accepted('job-2', 'r2'), s), false);
});

test('the connection breaks before the answer: the button comes back, with the reason', () => {
  const s = closed(pending(initialJobState, 'r1'));
  assert.equal(isWorking(s), false, 'no waiting for an answer that can never come');
  assert.equal(s.error?.code, 'request_lost');

  // The result of the selection before is not taken away by it.
  const again = closed(pending(finished('job-1'), 'r2'));
  assert.equal(again.error?.code, 'request_lost');
  assert.equal(again.result?.code, 'SONG ONE');
});

test('the connection breaks while the code is written again: nothing is lost', () => {
  const s = closed(pending(finished('job-1'), 'r2', 'job-1'));
  assert.equal(s.error, null, 'the next connection asks for this job again, so there is nothing to report');
  assert.equal(s.jobId, 'job-1');
  assert.equal(s.pendingRequestId, null);
  // The server had already started: its answers count.
  const back = on(on(s, status('job-1', 'generating', 2)), result('job-1', 'REWRITTEN', 2));
  assert.equal(back.result?.code, 'REWRITTEN');
});

test('a connection that breaks with nothing on the wire changes only the connection', () => {
  const s = on(on(pending(initialJobState, 'r1'), accepted('job-1', 'r1')), status('job-1', 'transcribing'));
  assert.deepEqual(closed(s), { ...s, connection: 'closed' });
});

// --- errors that belong to something else -----------------------------------
test('the last word of the old job does not end the new request', () => {
  const s = pending(finished('job-1'), 'r2');
  assert.equal(on(s, { type: 'job.error', jobId: 'job-1', code: 'cancelled', message: 'cancelled' }), s);
});

test('a refusal that comes after "Replace file" paints no banner', () => {
  const s = jobReducer(pending(initialJobState, 'r1'), { kind: 'reset' });
  assert.equal(on(s, { type: 'job.error', requestId: 'r1', code: 'rate_limited', message: 'enough' }), s);
});

test('an error that names neither job nor request is shown', () => {
  // The server could not read a message: that is nobody else's error.
  const s = on(pending(initialJobState, 'r1'), { type: 'job.error', code: 'bad_message', message: 'what?' });
  assert.equal(s.error?.code, 'bad_message');
  assert.equal(isWorking(s), false);
});

// --- a second selection of the same song ------------------------------------
test('the result stays while the next one is made', () => {
  let s = pending(finished('job-1'), 'r2');
  assert.equal(s.result?.code, 'SONG ONE');
  s = on(on(s, accepted('job-2', 'r2')), status('job-2', 'transcribing'));
  assert.equal(s.result?.code, 'SONG ONE', 'its music plays on, and what was typed into it is not lost');
  assert.notEqual(s.result?.jobId, s.jobId, 'which is how the screen tells a new one from a rewrite');
  s = on(s, result('job-2', 'SONG TWO'));
  assert.equal(s.result?.code, 'SONG TWO');
});

test('when the next one fails, a reload still comes back to the result', () => {
  const s = on(pending(finished('job-1'), 'r2'), accepted('job-2', 'r2'));
  const failed = { type: 'job.error', jobId: 'job-2', code: 'nothing_heard', message: 'silence' };
  assert.deepEqual(keepEffect(failed, s), { kind: 'remember', jobId: 'job-1' });
  assert.equal(on(s, failed).result?.code, 'SONG ONE');
});

test('when a rewrite fails, a reload comes back to the code from before', () => {
  const running = on(pending(finished('job-1'), 'r2', 'job-1'), accepted('job-1', 'r2', 'generating', 2));
  const failed = { type: 'job.error', jobId: 'job-1', revision: 2, code: 'codegen_failed', message: 'no' };
  assert.deepEqual(keepEffect(failed, running), { kind: 'remember', jobId: 'job-1' });

  // What the server sends to the page after the reload: the code, then the error.
  let s = jobReducer(initialJobState, { kind: 'restore', jobId: 'job-1' });
  s = on(s, result('job-1', 'SONG ONE'));
  assert.deepEqual(keepEffect(failed, s), { kind: 'remember', jobId: 'job-1' }, 'and the next reload as well');
  s = on(s, failed);
  assert.equal(s.result?.code, 'SONG ONE');
  assert.equal(s.error?.code, 'codegen_failed');
  assert.equal(isWorking(s), false);
});

test('a reload during a rewrite shows the code from before, and that the next one is made', () => {
  let s = jobReducer(initialJobState, { kind: 'restore', jobId: 'job-1' });
  s = on(on(s, result('job-1', 'SONG ONE')), status('job-1', 'generating', 2));
  assert.equal(isWorking(s), true);
  assert.equal(s.result?.code, 'SONG ONE');
  assert.equal(on(s, result('job-1', 'REWRITTEN', 2)).result?.code, 'REWRITTEN');
});

test('a job the server does not know any more is not worth coming back to', () => {
  const gone = { type: 'job.error', jobId: 'job-1', code: 'job_not_found', message: 'expired' };
  assert.deepEqual(keepEffect(gone, finished('job-1')), { kind: 'forget' });
});

test('a refused rewrite does not make a reload forget the song', () => {
  const s = pending(finished('job-1'), 'r2', 'job-1');
  const refusal = { type: 'job.error', jobId: 'job-1', requestId: 'r2', code: 'rate_limited', message: 'enough' };
  assert.deepEqual(keepEffect(refusal, s), { kind: 'none' });
  const after = on(s, refusal);
  assert.equal(after.error?.code, 'rate_limited');
  assert.equal(after.result?.code, 'SONG ONE');
  assert.equal(isWorking(after), false, 'and the visitor can try again');
});

const notes = (jobId, revision = 1) => ({ type: 'job.notes', jobId, revision, events: [], tempoBpm: 120, offsetSec: 0, stepsPerBar: 16 });

test('the notes are there until the code is, and stay when it fails', () => {
  const working = on(on(pending(initialJobState, 'r1'), accepted('job-1', 'r1')), notes('job-1'));
  assert.equal(working.notes?.jobId, 'job-1');
  assert.equal(on(working, result('job-1', 'CODE')).notes, null, 'the result has them');
  const failed = on(working, { type: 'job.error', jobId: 'job-1', revision: 1, code: 'codegen_failed', message: '' });
  assert.deepEqual([failed.status, failed.notes?.jobId], ['error', 'job-1']);
  assert.equal(pending(failed, 'r2', 'job-1').notes?.jobId, 'job-1', 'the code is written from them once more');
  assert.equal(pending(failed, 'r2').notes, null, 'another part');
  assert.equal(jobReducer(failed, { kind: 'letGo' }).notes, null);
  const stopped = on(working, { type: 'job.error', jobId: 'job-1', revision: 1, code: 'cancelled', message: '' });
  assert.equal(stopped.notes, null, 'nobody wants them');
});

test('the notes of another song are none of ours', () => {
  const s = on(pending(initialJobState, 'r1'), accepted('job-1', 'r1'));
  assert.equal(on(s, notes('job-0')).notes, null);
});

test('the place in line is said for as long as it is true', () => {
  const s = on(on(pending(initialJobState, 'r1'), accepted('job-1', 'r1')), { ...status('job-1', 'queued'), before: 2 });
  assert.equal(placeInLine(s), ': 2 songs before yours');
  assert.equal(placeInLine({ before: 1 }), ': 1 song before yours');
  assert.equal(placeInLine({ before: 0 }), ': yours is next');
  assert.equal(placeInLine(on(s, status('job-1', 'transcribing'))), '', 'also with a server that never says it');
});
