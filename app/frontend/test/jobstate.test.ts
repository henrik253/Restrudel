// jobstate.test.ts — the guards that keep one song's answers out of another
// song's screen. Pure reducer, so Node runs it with no browser and no React
// (node --test strips the types).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialJobState, isWorking, jobReducer, keepEffect, WORKING } from '../src/lib/jobstate.ts';

const on = (state, msg) => jobReducer(state, { kind: 'server', msg });
const accepted = (jobId, requestId, status = 'queued', revision = 1) =>
  ({ type: 'job.accepted', jobId, requestId, revision, status });
const status = (jobId, s, revision = 1) => ({ type: 'job.status', jobId, revision, status: s });
const result = (jobId, code, revision = 1) =>
  ({ type: 'job.result', jobId, revision, code, codegen: 'llm', tempoBpm: 120, events: [], timings: {} });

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
  assert.deepEqual(keepEffect(err(undefined), ours), { kind: 'forget' }, 'an error without a job is ours');
  assert.deepEqual(keepEffect(err('job-9'), ours), { kind: 'none' });
  assert.deepEqual(keepEffect(status('job-1', 'transcribing'), ours), { kind: 'none' });
  assert.deepEqual(keepEffect({ type: 'hello' }, ours), { kind: 'none' });
});

test('every stage the server can be in counts as working', () => {
  for (const stage of ['queued', 'cutting', 'transcribing', 'generating']) {
    assert.equal(WORKING.has(stage), true, `${stage} must count as working`);
    assert.equal(isWorking({ status: stage, restoring: false }), true);
  }
  for (const stage of ['idle', 'done', 'error']) {
    assert.equal(isWorking({ status: stage, restoring: false }), false);
  }
});
