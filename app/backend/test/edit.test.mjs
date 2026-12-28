// edit.test.mjs — "change this code": the wish decides what is different, and
// everything else stays what the visitor has on the sheet, letter by letter.
//
// The language model is a stub here: these tests are about what we ask it, and
// about what we do with an answer, a good one or a bad one.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { applyAnswer, buildChangePrompt, changeCode } from '../src/codegen/edit.mjs';
import { measurer } from '../src/lib/measure.mjs';
import { createApp } from '../src/server.mjs';
import { readSteps } from '../src/store.mjs';
import {
  closeAfterEach, encodeJobCreate, findDataGenDir, makeTestWav, noSqlite, openTab, tempDir, testConfig, until,
} from './helpers.mjs';

const dataGenDir = findDataGenDir();
const needsEngine = dataGenDir ? false : 'data_gen node_modules not installed (run npm install in data_gen/)';
const closing = closeAfterEach();

const SIXTEENTHS = { bpm: 120, start: 0, steps: 16 };
const EVENTS = [
  { onset: 0, duration: 0.5, pitch: 36, velocity: 100, channel: 'drums' },
  { onset: 0.5, duration: 0.5, pitch: 45, velocity: 90, channel: 'pitched', program: 38 },
];

/** Code as a converter has written it, with traces of a visitor in it: a comment, odd spaces, a line of their own. */
const CODE = `setcpm(120/4)

$: note(\`<
    [a1 - c2 -]
    [e2  -  g2 -]>\`)
  .sound("sawtooth").lpf(800)

$: s("bd hh sd hh").bank("RolandTR909")   // MINE
$: s("cp*2")  .gain( .3 )
`;
const LINES = CODE.split('\n');
/** The code with other text in these lines. */
const withLines = (changes) => LINES.map((line, i) => changes[i + 1] ?? line).join('\n');
const block = (lines, text) => `<change lines="${lines}">\n${text}\n</change>`;
const DARKER = block(6, '  .sound("sawtooth").lpf(300)');
const SOFTER = block(8, '$: s("bd hh sd hh").bank("RolandTR909").gain(.4)   // MINE');

/** The place of a piece of the code, as the page sends it. */
const piece = (text, code = CODE) => ({ from: code.indexOf(text), to: code.indexOf(text) + text.length });

/** A language model that gives these answers one after the other and writes down what it was asked. */
function model(...answers) {
  const asked = [];
  return {
    asked,
    async complete(system, prompt, options) {
      asked.push({ system, prompt, ...options });
      const answer = answers[Math.min(asked.length, answers.length) - 1];
      if (answer instanceof Error) throw answer;
      return { model: 'stub', source: 'stub', ...(typeof answer === 'string' ? { text: answer } : answer) };
    },
  };
}

const change = (llm, more = {}) => changeCode({
  code: CODE, wish: 'darker bass', marked: null, events: EVENTS, grid: SIXTEENTHS, config: testConfig({ dataGenDir }), llm, ...more,
});

describe('the lines that an answer names', () => {
  const all = { from: 1, to: LINES.length };
  const applied = (answer, free = all, code = CODE) => applyAnswer(answer, code, free).code;

  it('are different, and every other line is the same letter by letter', () => {
    assert.equal(applied(`${DARKER}\n${SOFTER}`), withLines({
      6: '  .sound("sawtooth").lpf(300)', 8: '$: s("bd hh sd hh").bank("RolandTR909").gain(.4)   // MINE',
    }));
    assert.equal(applied(`${SOFTER}\n${DARKER}`), applied(`${DARKER}\n${SOFTER}`), 'in any order');
  });

  it('can become more, fewer or none', () => {
    assert.equal(applied(block(9, `${LINES[8]}\n$: s("oh")`)), CODE.replace(LINES[8], `${LINES[8]}\n$: s("oh")`));
    assert.equal(applied(block('8-9', '$: s("bd*4")')), [...LINES.slice(0, 7), '$: s("bd*4")', ''].join('\n'));
    assert.equal(applied('<change lines="9"></change>'), CODE.replace(`${LINES[8]}\n`, ''));
    assert.equal(applied(block(1, `// slow\n${LINES[0]}`)), `// slow\n${CODE}`);
  });

  it('may come in every form a model likes to give them', () => {
    const wanted = withLines({ 6: '  .sound("sawtooth").lpf(300)' });
    for (const answer of [
      `Here is the darker bass:\n\n${DARKER}\n\nEnjoy!`,
      '<change lines="6">\n```js\n  .sound("sawtooth").lpf(300)\n```\n</change>',
      '<change lines="6">\n6|   .sound("sawtooth").lpf(300)\n</change>',
      '<change lines=\'6-6\'>  .sound("sawtooth").lpf(300)</change>',
      '<change line="6">\n  .sound("sawtooth").lpf(300)\n</change>',
      block('5–7', withLines({ 6: '  .sound("sawtooth").lpf(300)' }).split('\n').slice(4, 7).join('\n')),
      `\`\`\`javascript\n${wanted}\n\`\`\``,
      `\`\`\`js\n${wanted.trimEnd().split('\n').map((line, i) => `${i + 1}| ${line}`).join('\n')}\n\`\`\``,
    ]) assert.equal(applied(answer), wanted, answer);
  });

  it('are refused, with a reason, when nothing can be made of them', () => {
    const problem = (answer, free = all) => applyAnswer(answer, CODE, free).problem;
    assert.match(problem('I would lower the filter in line 6.'), /no <change/);
    assert.match(problem(''), /no <change/);
    assert.match(problem(block(6, LINES[5])), /nothing .* is different/);
    assert.match(problem(block('9-12', 'x')), /only the lines 1-10/);
    assert.match(problem(block(0, 'x')), /only the lines 1-10/);
    assert.match(problem(block('7-6', 'x')), /only the lines/);
    assert.match(problem(`${DARKER}${block('5-6', 'x')}`), /two blocks change line 6/);
  });

  it('are not taken when the answer breaks off: half a wish is none', () => {
    for (const answer of [`${DARKER}\n<change lines="8">\n$: s("bd hh`, '```js\nsetcpm(120/4)\n$: no']) {
      assert.match(applyAnswer(answer, CODE, all).problem, /breaks off/);
    }
  });

  it('and nothing outside the marked piece can be different', () => {
    const marked = { from: 4, to: 6 };
    const notes = '    [a1 - c3 -]';
    assert.deepEqual(applyAnswer(`${DARKER}\n${SOFTER}`, CODE, marked), { code: withLines({ 6: '  .sound("sawtooth").lpf(300)' }), leftOut: true });
    assert.equal(applied(block('3-8', withLines({ 4: notes, 8: 'gone' }).split('\n').slice(2, 8).join('\n')), marked),
      withLines({ 4: notes }), 'the lines around it are put back');
    assert.equal(applied(`\`\`\`\n${withLines({ 1: 'setcpm(1)', 4: notes })}\n\`\`\``, marked), withLines({ 4: notes }), 'and in a whole code too');
    assert.match(applyAnswer(SOFTER, CODE, marked).problem, /only lines 4-6 may change/);
    assert.match(applyAnswer(block('3-5', 'x'), CODE, marked).problem, /only lines 4-6 may change/, 'who knows what of x belongs outside');
    // More lines right behind the marked ones, and right before them, are no change of the others.
    assert.equal(applied(block('6', `${LINES[5]}\n  .room(.4)`), marked), CODE.replace(LINES[5], `${LINES[5]}\n  .room(.4)`));
    assert.equal(applied(block('4', `    [e1 - - -]\n${LINES[3]}`), marked), CODE.replace(LINES[3], `    [e1 - - -]\n${LINES[3]}`));
  });
});

describe('the question to the language model', () => {
  const ask = (more = {}) => buildChangePrompt({ code: CODE, wish: ' darker bass\n', marked: null, events: EVENTS, grid: SIXTEENTHS, ...more });

  it('has the code with the numbers of its lines, the notes that were heard, and the wish', () => {
    const question = ask();
    assert.ok(question.includes(`<code>\n${LINES.map((line, i) => `${i + 1}| ${line}`).join('\n')}\n</code>`));
    assert.match(question, /<heard>\nTempo: 120 bpm; 1 bar[\s\S]*bar 1: bd ~ ~ ~/);
    assert.match(question, /<wish>\ndarker bass\n<\/wish>$/);
    assert.ok(!question.includes('<marked>'));
  });

  it('has them on the grid of the code', () => {
    const late = EVENTS.map((e) => ({ ...e, onset: e.onset + 0.2 }));
    assert.match(ask({ events: late, grid: { bpm: 120, start: 0.2, steps: 12 } }), /, 12 steps per bar\.[^]*bar 1: bd ~ ~ ~[^]*bar 1: ~ ~ ~ a2 ~ ~/);
  });

  it('names the lines of the marked piece, however it was marked', () => {
    assert.match(ask({ marked: piece('sawtooth') }), /<marked>\nsawtooth\n<\/marked>\nOnly line 6 may change/);
    assert.match(ask({ marked: { from: piece('[a1').from, to: piece('[e2').to } }), /Only lines 4-5 may change/);
    // From the end of the line before to the beginning of the line after: still only this line.
    const whole = { from: CODE.indexOf(LINES[7]) - 1, to: CODE.indexOf(LINES[8]) };
    assert.match(ask({ marked: whole }), /Only line 8 may change/);
  });
});

describe('a change', { skip: needsEngine }, () => {
  it('is what the wish says and nothing else, and it runs', async () => {
    const llm = model(DARKER);
    const result = await change(llm);
    assert.deepEqual(result, {
      code: withLines({ 6: '  .sound("sawtooth").lpf(300)' }), attempts: 1, llm: { model: 'stub', source: 'stub' },
      change: { wish: 'darker bass', notes: 'The notes are the same.' },
    });
    assert.equal(llm.asked.length, 1);
  });

  it('says whether the song is still the same', async () => {
    const notes = async (answer) => (await change(model(answer))).change.notes;
    // The recording is one bar long, so that is what it counts in, although it listens to four.
    assert.equal(await notes(block(8, '$: s("bd hh cp hh").bank("RolandTR909")')), '1 note is different.');
    // The visitor has written more than there was in the recording: this one is in bar 4.
    assert.equal(await notes(block(5, '    [e2  -  g2 -] [a1 - c2 -] [e2 - a2 -]>`)')), '1 note is different.');
    assert.equal(await notes(block(1, 'setcpm(140/4)')), 'The notes are the same, the tempo is different.');
    assert.equal(await notes(block('1-4', 'setcpm(90/4)\n\n$: note(`<\n    [a1 - d2 -]')), '1 note and the tempo are different.');
    assert.equal(await notes(block(9, '$: s("cp*2").gain(0)')), '2 notes are different.', 'what nobody hears is gone');
  });

  it('may be about the notes when the wish is', async () => {
    const slow = '$: s("bd hh").slow(2).bank("RolandTR909")   // MINE';
    assert.equal((await change(model(block(8, slow)), { wish: 'half-time drums' })).code, withLines({ 8: slow }));
  });

  it('has a second try that knows what was wrong with the first', async () => {
    const llm = model(block(6, '  .sound("sawtooth").lpf(300'), DARKER);
    const messages = [];
    const result = await change(llm, { onProgress: (message, { attempt }) => messages.push([message, attempt]) });
    assert.equal(result.attempts, 2);
    assert.equal(result.code, withLines({ 6: '  .sound("sawtooth").lpf(300)' }));
    const [first, second] = llm.asked.map((question) => question.prompt);
    assert.ok(second.startsWith(first), 'the whole question again');
    assert.ok(second.includes('.lpf(300\n'), 'with the answer that was bad');
    assert.match(second, /It was rejected: the code does not run with it: Unexpected token/);
    assert.deepEqual(messages, [['changing the code …', 1], ['trying it once more …', 2]]);
  });

  it('ends after two bad answers, whatever is bad about them', async () => {
    for (const answer of [
      'No.', // no change in it
      block(6, '  .lpf('), // does not run
      block('6-9', ')'), // runs, perhaps, but plays nothing
      { text: DARKER, stopReason: 'max_tokens' }, // there was more to come
    ]) {
      const llm = model(answer);
      await assert.rejects(change(llm), (e) => {
        assert.equal(e.code, 'change_failed');
        assert.match(e.message, /^The change did not work out, so the code is as it was \(.+\)\.$/);
        assert.ok(!/bass|lpf|sawtooth|MINE/.test(e.message), 'nothing of the visitor is in it');
        return true;
      });
      assert.equal(llm.asked.length, 2);
    }
  });

  it('that silences everything is a bad answer', async () => {
    const llm = model(block('8-9', '$: s("~")') + block('3-6', '$: s("~")'), DARKER);
    assert.equal((await change(llm)).attempts, 2);
    assert.match(llm.asked[1].prompt, /rejected: the code plays nothing any more\./);
  });

  it('of a marked piece says so when the answer went too far', async () => {
    for (const [first, reason] of [
      [SOFTER, /rejected: only line 6 may change\.\n/],
      [block(6, '  .sound(bass)') + block(1, 'const bass = "sawtooth"\nsetcpm(120/4)'),
        /rejected: the code does not run with it: .*bass.* What you changed outside of line 6 was left out\.\n/],
    ]) {
      const llm = model(first, DARKER);
      const result = await change(llm, { marked: piece('.lpf(800)') });
      assert.equal(result.code, withLines({ 6: '  .sound("sawtooth").lpf(300)' }));
      assert.match(llm.asked[1].prompt, reason);
    }
  });

  it('is not refused for what was wrong with the code before', async () => {
    // Runs in the browser, but not in our sandbox: it has no network.
    const own = `samples('github:somebody/samples')\n${CODE}`;
    const changed = await change(model(block(7, '  .sound("sawtooth").lpf(300)')), { code: own });
    assert.equal(changed.attempts, 1);
    assert.equal(changed.code, own.replace('lpf(800)', 'lpf(300)'));
    // Half typed. The change stays what it is, and so does the slip, which the page points out.
    const half = CODE.replace('.gain( .3 )', '.gain( .3 ');
    assert.equal((await change(model(DARKER), { code: half })).code, half.replace('lpf(800)', 'lpf(300)'));
    // But a change that breaks something of its own is. The code before is checked only once.
    const checks = [];
    await assert.rejects(change(model(block(7, '  .sound("sawtooth").lpf(')), {
      code: own, measure: measurer((row) => checks.push(row.error)),
    }), { code: 'change_failed' });
    assert.equal(checks.length, 3, 'two answers and the code before');
  });

  it('is checked in a limited time', async () => {
    const endless = CODE.replace('setcpm(120/4)', 'setcpm(120/4); while (true);');
    const took = [];
    const { code } = await change(model(DARKER), {
      code: endless,
      config: testConfig({ dataGenDir, changeCheckTimeoutMs: 1000 }),
      measure: measurer((row) => took.push(row.ms)),
    });
    assert.equal(code, endless.replace('lpf(800)', 'lpf(300)'), 'the same trouble before and after');
    assert.equal(took.length, 2);
    for (const ms of took) assert.ok(ms < 10_000, `${ms} ms`);
  });

  it('does not let the visitor wait for the code before it: that is read while the model writes', async () => {
    const checks = [];
    const measure = measurer((row) => checks.push(row.error ?? 'read'));
    const llm = model(DARKER);
    const slow = {
      async complete(...question) {
        await until('the code before the change is read', () => checks.length === 1, 60_000);
        return llm.complete(...question);
      },
    };
    assert.equal((await change(slow, { measure })).change.notes, 'The notes are the same.');
    assert.deepEqual(checks, ['read', 'read']);
    // And nobody goes on reading it when there is no answer to compare it with.
    await assert.rejects(change(model(new Error('no answer')), { measure }), { code: 'llm_failed' });
    await until('nobody reads any more', () => checks.length === 3);
    assert.equal(checks[2], 'cancelled');
  });

  it('takes no more room for an answer than the code can need', async () => {
    const llm = model(DARKER);
    await change(llm);
    assert.equal(llm.asked[0].maxTokens, 1000 + Math.ceil(CODE.length / 2));
    const long = model({ text: block(1, 'setcpm(100/4)') });
    await change(long, { code: `${CODE}${'// a long comment\n'.repeat(1000)}` });
    assert.equal(long.asked[0].maxTokens, 4000);
  });
});

describe('when the language model does not answer', () => {
  it('that is no failed change, and the reason is a code: a message can quote what was sent', async () => {
    const refused = Object.assign(new Error(`400 cannot read "${CODE}"`), { status: 400, error: { error: { type: 'invalid_request_error' } } });
    await assert.rejects(change(model(refused)), {
      code: 'llm_failed', message: 'The language model could not be asked for the change (400 invalid_request_error).',
    });
    await assert.rejects(change(model(new Error(CODE))), { code: 'llm_failed', message: /\(no answer\)/ });
  });

  it('it is asked once more when that came at once, and not a third time', async () => {
    const busy = Object.assign(new Error('busy'), { status: 529 });
    const llm = model(busy, DARKER);
    assert.equal((await change(llm)).code, CODE.replace('lpf(800)', 'lpf(300)'));
    assert.equal(llm.asked[1].prompt, llm.asked[0].prompt, 'the same question');
    const never = model(busy);
    await assert.rejects(change(never), { code: 'llm_failed', message: /\(529\)/ });
    assert.equal(never.asked.length, 2);
  });

  it('because it was stopped, it is stopped', async () => {
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(change(model(new Error('Request was aborted.')), { signal: abort.signal }), { code: 'cancelled' });
  });
});

// ------------------------------------------------------------ over the wire ---

/** A server that always hears the same notes, and whose language model gives these answers. */
async function startApp(llm, overrides = {}) {
  const app = closing(createApp(testConfig({
    transcriber: 'mock', defaultCodegen: 'm2s', dataGenDir: '/nonexistent', logLevel: 'error', ...overrides,
  })));
  app.jobManager.llm = llm;
  const lines = [];
  for (const level of ['debug', 'info', 'warn', 'error']) app.jobManager.log[level] = (line) => lines.push(line);
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  const { port } = app.server.address();
  return { app, port, log: lines };
}

/** A visitor with a finished conversion on the sheet. */
async function visitor(port) {
  const tab = closing(await openTab(port));
  tab.ws.send(encodeJobCreate({ requestId: 'c', prompt: 'grittier', snippet: { selStartSec: 0, selEndSec: 4 } }, makeTestWav(4)));
  const first = await tab.inbox.next((m) => m.type === 'job.result' || m.type === 'job.error');
  assert.equal(first.type, 'job.result', JSON.stringify(first));
  let n = 0;
  return {
    first,
    tab,
    /** Ask for a rewrite and wait for its end, or for the refusal. */
    async rewrite(request) {
      const requestId = `r${n += 1}`;
      const from = tab.inbox.all.length;
      tab.ws.send(JSON.stringify({ type: 'job.regenerate', requestId, jobId: first.jobId, ...request }));
      return tab.inbox.next((m) => m.type === 'job.result' || m.type === 'job.error', { from });
    },
  };
}

const TYPED = '// my own remark\ns("bd sd hh hh").gain(.8)';
const LOUDER = block(2, 's("bd sd hh hh").gain(1)');

describe('job.regenerate with code', () => {
  it('changes what the visitor has typed, not what the server has', async () => {
    const llm = model(LOUDER);
    const { port } = await startApp(llm);
    const { first, rewrite, tab } = await visitor(port);
    const result = await rewrite({ code: TYPED, prompt: 'louder' });
    assert.equal(result.code, '// my own remark\ns("bd sd hh hh").gain(1)');
    assert.deepEqual(result.change, { wish: 'louder' });
    assert.equal(result.revision, 2);
    assert.deepEqual(result.llm, { model: 'stub', source: 'stub' });
    // How the code was written from the notes is still true.
    for (const same of ['events', 'tempoBpm', 'offsetSec', 'stepsPerBar', 'codegen', 'rawCode', 'meta', 'transcriber']) assert.deepEqual(result[same], first[same], same);
    const stages = tab.inbox.all.filter((m) => m.type === 'job.status' && m.revision === 2);
    assert.deepEqual([...new Set(stages.map((m) => m.status))], ['generating', 'done']);
    assert.equal(stages[0].message, 'changing the code …');

    // A page that is loaded anew gets the same, with the wish.
    const reloaded = closing(await openTab(port));
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: first.jobId }));
    assert.deepEqual(await reloaded.inbox.next((m) => m.type === 'job.result'), result);
  });

  it('tells the model where the notes stand in the code, also when it does not begin with its clip', async () => {
    const llm = model(LOUDER);
    const { app, port } = await startApp(llm);
    // Three notes to a beat, 100 of them a minute, and the clip begins 0.15 s before the first.
    const thirds = Array.from({ length: 24 }, (_, i) => ({ onset: 0.15 + i * 0.2, duration: 0.05, pitch: i % 3 ? 42 : 36, velocity: 90, channel: 'drums' }));
    app.jobManager.transcriber = { transcribe: async () => ({ events: thirds, tempoBpm: 101.3 }) };
    const { first, rewrite } = await visitor(port);
    assert.deepEqual([first.tempoBpm, first.stepsPerBar], [100, 12]);
    assert.ok(Math.abs(first.offsetSec - 0.15) < 0.005, `${first.offsetSec}`);
    assert.equal(first.code, 'setcpm(100/4)\n\n$: stack(\n  s("bd*4"),\n  s("[~ hh hh]*4")\n).bank("RolandTR909")');
    const heard = /Tempo: 100 bpm; 2 bar\(s\) of 4\/4, 12 steps per bar\.[^]*bar 1: bd hh hh bd hh hh bd hh hh bd hh hh\n/;
    await rewrite({ code: TYPED, prompt: 'louder' });
    assert.match(llm.asked[0].prompt, heard);
    // The next change stands on the same grid, and a result from before knows nothing of one.
    await rewrite({ code: TYPED, prompt: 'louder' });
    assert.match(llm.asked[1].prompt, heard);
    const { result } = app.jobManager.get(first.jobId);
    delete result.offsetSec;
    delete result.stepsPerBar;
    await rewrite({ code: TYPED, prompt: 'louder' });
    assert.match(llm.asked[2].prompt, /Tempo: 100 bpm; 3 bar\(s\) of 4\/4, 16 steps per bar\./);
  });

  it('of an example says no more when the example was converted', async () => {
    const { app, port } = await startApp(model(LOUDER));
    const { first, rewrite } = await visitor(port);
    app.jobManager.get(first.jobId).result.madeAt = 1;
    assert.equal((await rewrite({ code: TYPED, prompt: 'louder' })).madeAt, undefined);
  });

  it('changes nothing about a rewrite from the notes, before or after it', async () => {
    const { app, port } = await startApp(model(LOUDER));
    const { first, rewrite } = await visitor(port);
    const job = app.jobManager.get(first.jobId);
    await rewrite({ code: TYPED, prompt: 'louder', bpmOverride: 200, codegen: 'llm' });
    assert.deepEqual([job.prompt, job.codegen, job.tempoBpm], ['grittier', 'm2s', first.tempoBpm]);
    const again = await rewrite({});
    assert.deepEqual([again.code, again.tempoBpm, again.change], [first.code, first.tempoBpm, undefined]);
    const slower = await rewrite({ bpmOverride: 90 });
    assert.match(slower.code, /^setcpm\(90\/4\)\n/);
    assert.deepEqual([slower.tempoBpm, slower.meta.tempo.heard], [90, 'typed']);
    assert.equal(job.edit, null, 'the code of the visitor is not kept for longer than it is needed');
  });

  it('leaves everything as it is when it does not work out, and can be tried again', async () => {
    const llm = model('No.', 'No.', LOUDER);
    const { port, log } = await startApp(llm);
    const { first, rewrite } = await visitor(port);
    const failure = await rewrite({ code: TYPED, prompt: 'louder' });
    assert.equal(failure.code, 'change_failed');
    assert.equal(failure.revision, 2);
    const reloaded = closing(await openTab(port));
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: first.jobId }));
    await reloaded.inbox.next((m) => m.type === 'job.error');
    assert.deepEqual(reloaded.inbox.all.slice(1), [first, failure], 'first the code, then what went wrong');
    assert.equal((await rewrite({ code: TYPED, prompt: 'louder' })).revision, 3);
    assert.match(log.join('\n'), /failed \[change_failed\]/);
  });

  it('refuses what it cannot be, before it counts for anything', async () => {
    const llm = model(LOUDER);
    const { app, port } = await startApp(llm, { limits: { regenerationsPerHour: 1, maxCodeChars: 100 } });
    const { first, rewrite } = await visitor(port);
    const refused = async (request, code) => {
      const answer = await rewrite(request);
      assert.deepEqual([answer.type, answer.code, answer.jobId], ['job.error', code, first.jobId], JSON.stringify(request));
    };
    const louder = { code: TYPED, prompt: 'louder' };
    for (const code of [null, 5, {}, ['s("bd")'], '', ' \n']) await refused({ ...louder, code }, 'bad_message');
    for (const prompt of [undefined, null, 5, '', ' ']) await refused({ ...louder, prompt }, 'bad_message');
    for (const marked of [
      null, 5, 'bd', [], {}, { from: 0 }, { from: '0', to: '5' }, { from: 0.5, to: 5 }, { from: -1, to: 5 },
      { from: 5, to: 5 }, { from: 6, to: 5 }, { from: 0, to: TYPED.length + 1 }, { from: 16, to: 17 }, // only a line break
    ]) await refused({ ...louder, marked }, 'bad_message');
    await refused({ ...louder, code: `${TYPED}${' '.repeat(100)}` }, 'code_too_long');
    await refused({ ...louder, prompt: 'x'.repeat(2001) }, 'prompt_too_long');
    assert.equal(app.jobManager.get(first.jobId).revision, 1);
    assert.equal(llm.asked.length, 0);

    // The only one of this hour is still there, and it is one of those.
    assert.equal((await rewrite({ ...louder, marked: { from: 17, to: TYPED.length } })).type, 'job.result');
    await refused(louder, 'rate_limited');
    await refused({}, 'rate_limited');
  });

  it('takes no more of the marked piece than its two places', async () => {
    const { app, port } = await startApp(model(LOUDER));
    const { first, rewrite } = await visitor(port);
    await rewrite({ code: TYPED, prompt: 'louder', marked: { from: 17, to: 20, more: 'x'.repeat(5000) } });
    assert.deepEqual(app.jobManager.get(first.jobId).edit, { code: TYPED, wish: 'louder', marked: { from: 17, to: 20 } });
  });

  it('writes nothing of the visitor into a log, whatever happens', async () => {
    const quoting = Object.assign(new Error(`cannot read ${TYPED} and "louder please"`), { status: 400 });
    const llm = model(LOUDER, 'my own remark', 'louder please', quoting, block(2, 's("my own remark'));
    const { app, port, log } = await startApp(llm, { dataGenDir: dataGenDir ?? '/nonexistent' });
    const everything = [];
    const { write } = process.stderr;
    process.stderr.write = (text) => { everything.push(String(text)); return true; };
    try {
      const { rewrite } = await visitor(port);
      const louder = { code: TYPED, prompt: 'louder please' };
      const ends = [];
      for (let i = 0; i < 4; i += 1) ends.push((await rewrite(louder)).code);
      ends.push((await rewrite({ ...louder, code: 5 })).code, (await rewrite({ ...louder, marked: { from: 'my own remark' } })).code);
      assert.deepEqual(ends.slice(1), ['change_failed', 'llm_failed', 'change_failed', 'bad_message', 'bad_message']);
    } finally {
      process.stderr.write = write;
    }
    assert.ok(log.length >= 5, `there was something to read: ${log.length} lines`);
    for (const line of [...log, ...everything]) assert.ok(!/my own remark|louder please|bd sd/.test(line), line);
    assert.equal(app.jobManager.activeCount, 0);
  });

  it('has its row in the numbers, and nothing of the visitor in it', { skip: noSqlite }, async () => {
    const dir = tempDir();
    const { port } = await startApp(model(LOUDER, 'No.', 'No.'), { dataDir: dir, uploads: { dir: undefined } });
    const { rewrite } = await visitor(port);
    await rewrite({ code: TYPED, prompt: 'louder' });
    await rewrite({ code: TYPED, prompt: 'louder' });
    const rows = readSteps(dir, 0).filter((row) => row.revision > 1);
    assert.deepEqual(rows.map((row) => [row.revision, row.step, row.error]), [
      // There is no engine here: the code before and the one after it have the same trouble.
      [2, 'check', 'not_valid'], [2, 'llm', null], [2, 'check', 'not_valid'], [2, 'change', null],
      [3, 'check', 'not_valid'], [3, 'llm', null], [3, 'llm', null], [3, 'change', 'change_failed'],
    ]);
    assert.ok(!/louder|remark/.test(JSON.stringify(rows)));
  });

  it('goes on after a restart in the middle, and leaves nothing behind after the hour', { skip: noSqlite }, async () => {
    const dir = tempDir();
    const disk = { dataDir: dir, uploads: { dir: undefined } };
    let asked = 0;
    const slow = { complete: (system, prompt, { signal }) => new Promise((_, reject) => {
      asked += 1;
      signal.addEventListener('abort', () => reject(new Error('Request was aborted.')));
    }) };
    const before = await startApp(slow, disk);
    const { first, tab } = await visitor(before.port);
    tab.ws.send(JSON.stringify({
      type: 'job.regenerate', jobId: first.jobId, code: TYPED, prompt: 'louder please', marked: { from: 17, to: TYPED.length },
    }));
    await until('the question to the language model', () => asked === 1);
    await before.app.close();

    const llm = model(LOUDER);
    const after = await startApp(llm, disk);
    const reloaded = closing(await openTab(after.port));
    reloaded.ws.send(JSON.stringify({ type: 'job.subscribe', jobId: first.jobId }));
    const result = await reloaded.inbox.next((m) => m.type === 'job.result' && m.revision === 2);
    assert.equal(result.code, '// my own remark\ns("bd sd hh hh").gain(1)');
    assert.deepEqual(result.change, { wish: 'louder please' });
    assert.match(llm.asked[0].prompt, /1\| \/\/ my own remark[\s\S]*Only line 2 may change/);

    const holding = (text) => readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile() && readFileSync(join(file.parentPath, file.name)).includes(text)).map((file) => file.name);
    assert.notDeepEqual(holding('my own remark'), [], 'it has to be there first');
    after.app.jobManager.get(first.jobId).finishedAt -= 60 * 60 * 1000 + 1;
    after.app.jobManager.sweep();
    for (const text of ['my own remark', 'louder please']) assert.deepEqual(holding(text), [], text);
  });
});
